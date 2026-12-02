import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    parent: { findUnique: vi.fn() },
    student: { findUnique: vi.fn() },
    attendance: { findMany: vi.fn(), upsert: vi.fn() },
    schoolClass: { findUnique: vi.fn() },
    section: { findUnique: vi.fn() },
    enrollment: { findMany: vi.fn() },
    $transaction: vi.fn()
  }
}));
vi.mock("../db.js", () => ({ prisma: prismaMock }));

const { attendanceRouter } = await import("./attendance.js");
const classId = "11111111-1111-4111-8111-111111111111";
const sectionId = "22222222-2222-4222-8222-222222222222";
const firstStudentId = "33333333-3333-4333-8333-333333333333";
const secondStudentId = "44444444-4444-4444-8444-444444444444";
const parentId = "55555555-5555-4555-8555-555555555555";

describe("attendance access and entry", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    vi.resetAllMocks();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = req.headers["x-role"] === "PARENT"
        ? { id: "parent-user", role: "PARENT", profileId: parentId }
        : { id: "teacher-user", role: "TEACHER", profileId: "teacher-profile" };
      next();
    });
    app.use("/api/attendance", attendanceRouter);
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/attendance`;
  });

  afterEach(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("limits parent history to the linked child, ignoring a requested student id", async () => {
    prismaMock.parent.findUnique.mockResolvedValue({ studentId: firstStudentId });
    prismaMock.student.findUnique.mockResolvedValue({ id: firstStudentId, fullName: "Child", admissionNo: "A-1" });
    prismaMock.attendance.findMany.mockResolvedValue([]);
    prismaMock.$transaction.mockImplementation((queries) => Promise.all(queries));

    const response = await fetch(`${baseUrl}?studentId=${secondStudentId}`, {
      headers: { "x-role": "PARENT" }
    });

    expect(response.status).toBe(200);
    expect(prismaMock.attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: firstStudentId }
    }));
    expect(prismaMock.attendance.findMany).not.toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: secondStudentId }
    }));
  });

  it("rejects attendance entry by a teacher who is not the assigned class teacher", async () => {
    prismaMock.schoolClass.findUnique.mockResolvedValue({ id: classId, classTeacherId: "different-teacher" });

    const response = await fetch(baseUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId,
        sectionId,
        date: "2026-12-02",
        records: [{ studentId: firstStudentId, status: "PRESENT" }]
      })
    });

    expect(response.status).toBe(403);
    expect(prismaMock.attendance.upsert).not.toHaveBeenCalled();
  });

  it("requires a status for every active student in the selected section", async () => {
    prismaMock.schoolClass.findUnique.mockResolvedValue({ id: classId, classTeacherId: "teacher-profile" });
    prismaMock.section.findUnique.mockResolvedValue({ classId });
    prismaMock.enrollment.findMany.mockResolvedValue([
      { studentId: firstStudentId },
      { studentId: secondStudentId }
    ]);

    const response = await fetch(baseUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId,
        sectionId,
        date: "2026-12-02",
        records: [{ studentId: firstStudentId, status: "PRESENT" }]
      })
    });

    expect(response.status).toBe(400);
    expect(prismaMock.attendance.upsert).not.toHaveBeenCalled();
  });
});
