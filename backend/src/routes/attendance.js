import { Router } from "express";
import { AttendanceStatus, Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { allowRoles } from "../middleware/auth.js";
import { asyncRoute, HttpError } from "../middleware/errors.js";

const attendanceRouter = Router();
const staffOnly = allowRoles(Role.ADMIN, Role.TEACHER);
const attendanceDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD");
const rosterSelection = z.object({
  classId: z.string().uuid(),
  sectionId: z.string().uuid(),
  date: attendanceDate
});

function utcDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "Attendance date is invalid");
  }
  return date;
}

async function assertClassTeacher(user, classId) {
  const schoolClass = await prisma.schoolClass.findUnique({
    where: { id: classId },
    select: { id: true, name: true, classTeacherId: true }
  });
  if (!schoolClass) throw new HttpError(404, "Class not found");
  if (user.role === Role.TEACHER && schoolClass.classTeacherId !== user.profileId) {
    throw new HttpError(403, "Only the assigned class teacher can manage this attendance register");
  }
  return schoolClass;
}

attendanceRouter.get("/classes", staffOnly, asyncRoute(async (req, res) => {
  const classes = await prisma.schoolClass.findMany({
    where: req.user.role === Role.TEACHER ? { classTeacherId: req.user.profileId } : {},
    include: {
      academicYear: { select: { name: true, isCurrent: true } },
      sections: {
        orderBy: { name: "asc" },
        include: { _count: { select: { enrollments: { where: { active: true } } } } }
      }
    },
    orderBy: [{ grade: "asc" }, { name: "asc" }]
  });
  res.json(classes);
}));

attendanceRouter.get("/", asyncRoute(async (req, res) => {
  const user = req.user;
  if (user.role === Role.STUDENT || user.role === Role.PARENT) {
    let studentId = user.profileId;
    if (user.role === Role.PARENT) {
      const parent = await prisma.parent.findUnique({
        where: { id: user.profileId },
        select: { studentId: true }
      });
      if (!parent) throw new HttpError(403, "Parent profile is not linked to a student");
      studentId = parent.studentId;
    }
    const [student, items] = await prisma.$transaction([
      prisma.student.findUnique({
        where: { id: studentId },
        select: { id: true, fullName: true, admissionNo: true }
      }),
      prisma.attendance.findMany({
        where: { studentId },
        orderBy: { date: "desc" },
        select: { id: true, date: true, status: true, note: true }
      })
    ]);
    res.json({ student, items });
    return;
  }

  const date = utcDate(attendanceDate.parse(
    typeof req.query.date === "string" ? req.query.date : new Date().toISOString().slice(0, 10)
  ));
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : "";
  if (user.role === Role.TEACHER && (!classId || !sectionId)) {
    throw new HttpError(400, "Select a class and section to open the attendance register");
  }
  if (Boolean(classId) !== Boolean(sectionId)) {
    throw new HttpError(400, "Select both a class and section");
  }
  if (classId && sectionId) {
    const schoolClass = await assertClassTeacher(user, classId);
    const section = await prisma.section.findUnique({
      where: { id: sectionId },
      select: { id: true, classId: true, name: true }
    });
    if (!section || section.classId !== schoolClass.id) {
      throw new HttpError(400, "Selected section does not belong to this class");
    }
    const enrollmentWhere = { active: true, classId, sectionId };
    const students = await prisma.student.findMany({
      where: { status: "ACTIVE", enrollments: { some: enrollmentWhere } },
      select: {
        id: true,
        fullName: true,
        admissionNo: true,
        enrollments: { where: enrollmentWhere, select: { rollNumber: true } }
      },
      orderBy: [{ fullName: "asc" }, { admissionNo: "asc" }]
    });
    const records = students.length ? await prisma.attendance.findMany({
      where: { date, studentId: { in: students.map(({ id }) => id) } },
      select: { studentId: true, status: true, note: true }
    }) : [];
    const recordByStudentId = new Map(records.map((record) => [record.studentId, record]));
    res.json({
      date: req.query.date ?? date.toISOString().slice(0, 10),
      className: schoolClass.name,
      sectionName: section.name,
      editable: user.role === Role.TEACHER,
      items: students.map((student) => ({
        studentId: student.id,
        fullName: student.fullName,
        admissionNo: student.admissionNo,
        rollNumber: student.enrollments[0]?.rollNumber,
        status: recordByStudentId.get(student.id)?.status ?? null,
        note: recordByStudentId.get(student.id)?.note ?? ""
      }))
    });
    return;
  }

  const items = await prisma.attendance.findMany({
    where: { date },
    include: {
      student: {
        select: {
          fullName: true,
          admissionNo: true,
          enrollments: {
            where: { active: true },
            select: { rollNumber: true, schoolClass: { select: { name: true } }, section: { select: { name: true } } }
          }
        }
      }
    },
    orderBy: [{ student: { fullName: "asc" } }]
  });
  res.json({ date: date.toISOString().slice(0, 10), editable: false, items });
}));

attendanceRouter.put("/", allowRoles(Role.TEACHER), asyncRoute(async (req, res) => {
  const input = z.object({
    ...rosterSelection.shape,
    records: z.array(z.object({
      studentId: z.string().uuid(),
      status: z.nativeEnum(AttendanceStatus),
      note: z.string().trim().max(500).optional().default("")
    })).min(1).max(500)
  }).parse(req.body);
  if (new Set(input.records.map(({ studentId }) => studentId)).size !== input.records.length) {
    throw new HttpError(400, "Each student can only be included once");
  }
  const schoolClass = await assertClassTeacher(req.user, input.classId);
  const section = await prisma.section.findUnique({
    where: { id: input.sectionId },
    select: { classId: true }
  });
  if (!section || section.classId !== schoolClass.id) {
    throw new HttpError(400, "Selected section does not belong to this class");
  }
  const date = utcDate(input.date);
  const enrolledStudents = await prisma.enrollment.findMany({
    where: { active: true, classId: input.classId, sectionId: input.sectionId, student: { status: "ACTIVE" } },
    select: { studentId: true }
  });
  const rosterIds = new Set(enrolledStudents.map(({ studentId }) => studentId));
  if (rosterIds.size !== input.records.length || input.records.some(({ studentId }) => !rosterIds.has(studentId))) {
    throw new HttpError(400, "Attendance must include every active student in this class section");
  }
  const saved = await prisma.$transaction(input.records.map(({ studentId, status, note }) => (
    prisma.attendance.upsert({
      where: { studentId_date: { studentId, date } },
      create: { studentId, date, status, note: note || null, enteredById: req.user.id },
      update: { status, note: note || null, enteredById: req.user.id }
    })
  )));
  res.json({ saved: saved.length });
}));

export { attendanceRouter };
