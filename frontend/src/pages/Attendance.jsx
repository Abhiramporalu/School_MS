import { useEffect, useMemo, useState } from "react";
import { CalendarCheck, Save } from "lucide-react";
import { api } from "../lib/api";
import { EmptyState, ErrorBanner, LoadingState, PageHeading } from "../components/Frame";

const statuses = ["PRESENT", "ABSENT", "LATE", "EXCUSED"];
//note
function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function statusClass(status) {
  return {
    PRESENT: "status-green",
    ABSENT: "status-red",
    LATE: "status-orange",
    EXCUSED: "status-grey"
  }[status] ?? "status-grey";
}

function AttendancePage({ role }) {
  const isStaff = role === "ADMIN" || role === "TEACHER";
  const canEdit = role === "TEACHER";
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [date, setDate] = useState(localDate);
  const [items, setItems] = useState([]);
  const [student, setStudent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedClass = classes.find((item) => item.id === classId);
  const sections = selectedClass?.sections ?? [];
  const summary = useMemo(() => statuses.reduce((counts, status) => {
    counts[status] = items.filter((item) => item.status === status).length;
    return counts;
  }, {}), [items]);

  async function load(nextClassId = classId, nextSectionId = sectionId, nextDate = date) {
    setLoading(true);
    setError("");
    try {
      if (!isStaff) {
        const result = await api("/attendance");
        setStudent(result.student);
        setItems(result.items);
      } else {
        const params = new URLSearchParams({ date: nextDate });
        if (nextClassId && nextSectionId) {
          params.set("classId", nextClassId);
          params.set("sectionId", nextSectionId);
        }
        const result = await api(`/attendance?${params}`);
        setItems(result.items);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load attendance");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!isStaff) {
      void load("", "", date);
      return;
    }
    api("/attendance/classes").then((classData) => {
      setClasses(classData);
      if (role === "TEACHER" && classData.length) {
        const firstClass = classData[0];
        const firstSection = firstClass.sections[0]?.id ?? "";
        setClassId(firstClass.id);
        setSectionId(firstSection);
        return load(firstClass.id, firstSection, date);
      }
      return load("", "", date);
    }).catch((reason) => {
      setError(reason instanceof Error ? reason.message : "Could not load classes");
      setLoading(false);
    });
  }, []);

  function updateRecord(studentId, field, value) {
    setItems((current) => current.map((item) => item.studentId === studentId
      ? { ...item, [field]: value }
      : item));
  }

  async function saveRegister() {
    if (items.some((item) => !item.status)) {
      setError("Choose an attendance status for every student before saving.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/attendance", {
        method: "PUT",
        body: JSON.stringify({
          classId,
          sectionId,
          date,
          records: items.map(({ studentId, status, note }) => ({ studentId, status, note }))
        })
      });
      setNotice(`Attendance saved for ${result.saved} students.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save attendance");
    } finally {
      setSaving(false);
    }
  }

  const heading = canEdit ? "Class attendance" : role === "ADMIN" ? "Attendance records" : "My attendance";
  const description = canEdit
    ? "Record daily attendance for your assigned class. Every active student must have a status."
    : role === "ADMIN"
      ? "Review attendance recorded by class teachers."
      : `Attendance history for ${student?.fullName ?? "your student record"}.`;

  return (
    <>
      <PageHeading
        eyebrow="SCHOOL RECORDS"
        title={heading}
        description={description}
      />
      {error && <ErrorBanner message={error} />}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      {isStaff && (
        <section className="panel attendance-controls">
          <label className="field">
            <span>Class</span>
            <select value={classId} onChange={(event) => {
              const nextClassId = event.target.value;
              const nextSectionId = classes.find((item) => item.id === nextClassId)?.sections[0]?.id ?? "";
              setClassId(nextClassId);
              setSectionId(nextSectionId);
              void load(nextClassId, nextSectionId, date);
            }}>
              {role === "ADMIN" && <option value="">All classes</option>}
              {classes.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.academicYear.name}</option>)}
            </select>
          </label>
          {classId && (
            <label className="field">
              <span>Section</span>
              <select value={sectionId} onChange={(event) => {
                setSectionId(event.target.value);
                void load(classId, event.target.value, date);
              }}>
                {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            <span>Attendance date</span>
            <input type="date" value={date} onChange={(event) => {
              setDate(event.target.value);
              void load(classId, sectionId, event.target.value);
            }} />
          </label>
          {canEdit && <button className="button button-primary" onClick={() => void saveRegister()} disabled={saving || loading || !items.length}>
            <Save size={15} /> {saving ? "Saving..." : "Save attendance"}
          </button>}
        </section>
      )}

      {!loading && items.length > 0 && (
        <div className="attendance-summary">
          {statuses.map((status) => (
            <div className="attendance-summary-card" key={status}>
              <span className={`status-pill ${statusClass(status)}`}>{status.toLowerCase()}</span>
              <strong>{summary[status]}</strong>
            </div>
          ))}
          {!isStaff && <div className="attendance-summary-card attendance-summary-total">
            <span>Recorded days</span><strong>{items.length}</strong>
          </div>}
        </div>
      )}

      {loading ? <LoadingState /> : !items.length ? (
        <section className="panel">
          <EmptyState
            title={isStaff && canEdit && !classes.length ? "No homeroom assigned" : "No attendance records"}
            message={isStaff
              ? canEdit && !classes.length
                ? "Ask an administrator to assign you as a class teacher."
                : "No attendance has been recorded for this selection yet."
              : "Attendance records will appear here after the class teacher submits the register."}
          />
        </section>
      ) : (
        <section className="panel">
          <div className="table-scroll">
            <table>
              <thead><tr>
                <th>{isStaff ? "STUDENT" : "DATE"}</th>
                {isStaff && <><th>ADMISSION NO.</th><th>ROLL NO.</th></>}
                {role === "ADMIN" && !classId && <><th>CLASS</th><th>SECTION</th></>}
                <th>STATUS</th>
                {!isStaff && <th>NOTE</th>}
              </tr></thead>
              <tbody>{items.map((item) => {
                const studentId = item.studentId ?? item.student?.id;
                const name = item.fullName ?? item.student?.fullName;
                return (
                  <tr key={item.id ?? studentId}>
                    <td>{isStaff
                      ? <strong>{name}</strong>
                      : new Date(item.date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                    </td>
                    {isStaff && <>
                      <td className="mono">{item.admissionNo ?? item.student?.admissionNo}</td>
                      <td>{item.rollNumber ?? "—"}</td>
                    </>}
                    {role === "ADMIN" && !classId && <>
                      <td>{item.student?.enrollments?.[0]?.schoolClass?.name ?? "—"}</td>
                      <td>{item.student?.enrollments?.[0]?.section?.name ?? "—"}</td>
                    </>}
                    <td>{canEdit
                      ? <select className="attendance-status-select" value={item.status ?? ""} onChange={(event) => updateRecord(studentId, "status", event.target.value)} aria-label={`Attendance status for ${name}`}>
                        <option value="">Choose status</option>
                        {statuses.map((status) => <option key={status} value={status}>{status.toLowerCase()}</option>)}
                      </select>
                      : <span className={`status-pill ${statusClass(item.status)}`}>{item.status.toLowerCase()}</span>}
                    </td>
                    {!isStaff && <td>{item.note || "—"}</td>}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      )}
      {!isStaff && student && <div className="attendance-student-caption">
        <CalendarCheck size={14} /> {student.fullName} · Admission {student.admissionNo}
      </div>}
    </>
  );
}

export default AttendancePage;
