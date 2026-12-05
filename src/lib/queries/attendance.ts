import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { attendance, students } from "@/db/schema";
import { attendanceSummary, type Mark } from "@/lib/attendance";

/** One batch's students and their saved marks for one day. */
export async function getAttendanceDay(batchId: string, date: string) {
  const roster = await db
    .select({ id: students.id, niatId: students.niatId, name: students.name, college: students.college, cfHandle: students.cfHandle })
    .from(students)
    .where(eq(students.batchId, batchId))
    .orderBy(asc(students.name), asc(students.niatId));
  const marks = roster.length
    ? await db
        .select({ studentId: attendance.studentId, status: attendance.status })
        .from(attendance)
        .where(and(eq(attendance.date, date), inArray(attendance.studentId, roster.map((s) => s.id))))
    : [];
  const saved: Record<string, Mark> = Object.fromEntries(marks.map((m) => [m.studentId, m.status]));
  return { students: roster, saved };
}

export type AttendanceDay = Awaited<ReturnType<typeof getAttendanceDay>>;

/**
 * A student's class attendance. Class days = days on which attendance was taken for
 * anyone in their batch; a class day without a Present mark counts as Absent.
 */
export async function getStudentAttendance(studentId: string, batchId: string) {
  const batchIds = (await db.select({ id: students.id }).from(students).where(eq(students.batchId, batchId))).map((s) => s.id);
  if (batchIds.length === 0) return attendanceSummary([], new Set());
  const [days, mine] = await Promise.all([
    db.selectDistinct({ date: attendance.date }).from(attendance).where(inArray(attendance.studentId, batchIds)).orderBy(desc(attendance.date)),
    db.select({ date: attendance.date }).from(attendance).where(and(eq(attendance.studentId, studentId), eq(attendance.status, "PRESENT"))),
  ]);
  return attendanceSummary(
    days.map((d) => d.date),
    new Set(mine.map((m) => m.date)),
  );
}
