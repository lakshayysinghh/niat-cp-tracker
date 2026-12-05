import "server-only";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { attendance, students } from "@/db/schema";
import { attendanceSummary, type Mark } from "@/lib/attendance";

/** One batch's students and their saved marks and remarks for one day. */
export async function getAttendanceDay(batchId: string, date: string) {
  const roster = await db
    .select({ id: students.id, niatId: students.niatId, name: students.name, college: students.college, cfHandle: students.cfHandle })
    .from(students)
    .where(eq(students.batchId, batchId))
    .orderBy(asc(students.name), asc(students.niatId));
  const marks = roster.length
    ? await db
        .select({ studentId: attendance.studentId, status: attendance.status, note: attendance.note })
        .from(attendance)
        .where(and(eq(attendance.date, date), inArray(attendance.studentId, roster.map((s) => s.id))))
    : [];
  const saved: Record<string, Mark> = {};
  const notes: Record<string, string> = {};
  for (const m of marks) {
    if (m.status) saved[m.studentId] = m.status;
    if (m.note) notes[m.studentId] = m.note;
  }
  return { students: roster, saved, notes };
}

export type AttendanceDay = Awaited<ReturnType<typeof getAttendanceDay>>;

/**
 * A student's class attendance. Class days = days on which attendance was taken for
 * anyone in their batch; a class day without a Present mark counts as Absent.
 */
export async function getStudentAttendance(studentId: string, batchId: string) {
  const batchIds = (await db.select({ id: students.id }).from(students).where(eq(students.batchId, batchId))).map((s) => s.id);
  if (batchIds.length === 0) return { ...attendanceSummary([], new Set()), notes: {} as Record<string, string> };
  const [days, mine] = await Promise.all([
    db
      .selectDistinct({ date: attendance.date })
      .from(attendance)
      .where(and(inArray(attendance.studentId, batchIds), isNotNull(attendance.status)))
      .orderBy(desc(attendance.date)),
    db.select({ date: attendance.date, status: attendance.status, note: attendance.note }).from(attendance).where(eq(attendance.studentId, studentId)),
  ]);
  const summary = attendanceSummary(
    days.map((d) => d.date),
    new Set(mine.filter((m) => m.status === "PRESENT").map((m) => m.date)),
  );
  // Reasons recorded for this student, by day (e.g. "sick, informed").
  const notes: Record<string, string> = Object.fromEntries(mine.filter((m) => m.note).map((m) => [m.date, m.note as string]));
  return { ...summary, notes };
}
