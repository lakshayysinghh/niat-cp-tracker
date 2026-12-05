import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { attendance, students } from "@/db/schema";
import { isValidDate, NOTE_MAX, todayIst } from "@/lib/attendance";
import { requireApiSession } from "@/lib/auth";
import { jsonError } from "@/lib/http";

const row = z.object({
  studentId: z.uuid(),
  /** final mark; null = not marked */
  status: z.enum(["PRESENT", "ABSENT"]).nullable(),
  /** final remark (reason); null or empty = none */
  note: z.string().max(NOTE_MAX).nullable().optional(),
});
const body = z.object({ date: z.string(), marks: z.array(row).min(1, "Nothing to save").max(2000) });

/**
 * PUT /api/attendance { date: "YYYY-MM-DD", marks: [{ studentId, status, note? }] }
 * Each entry is the student's FULL final state for that day (mark + remark). Rows left
 * with neither are removed. One atomic batch. -> { saved, cleared, date }
 */
export async function PUT(request: Request) {
  const auth = await requireApiSession();
  if (auth instanceof Response) return auth;

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Send { date, marks }");
  const { date, marks } = parsed.data;
  if (!isValidDate(date)) return jsonError(400, "BAD_DATE", "Use a real date, YYYY-MM-DD");
  if (date > todayIst()) return jsonError(400, "FUTURE_DATE", "You cannot mark attendance for a future day");

  const ids = [...new Set(marks.map((m) => m.studentId))];
  if (ids.length !== marks.length) return jsonError(400, "DUPLICATE_STUDENT", "Each student can appear once per save");
  const found = await db.select({ id: students.id }).from(students).where(inArray(students.id, ids));
  if (found.length !== ids.length) return jsonError(400, "UNKNOWN_STUDENT", "Some students no longer exist; reload the page");

  const now = new Date();
  const rows = marks.map((m) => ({ studentId: m.studentId, status: m.status, note: m.note?.trim() || null }));
  const keep = rows.filter((r) => r.status !== null || r.note !== null);
  const clear = rows.filter((r) => r.status === null && r.note === null).map((r) => r.studentId);

  const stmts: BatchItem<"pg">[] = [];
  if (keep.length) {
    stmts.push(
      db
        .insert(attendance)
        .values(keep.map((r) => ({ ...r, date, markedBy: auth.adminId, markedAt: now })))
        .onConflictDoUpdate({
          target: [attendance.studentId, attendance.date],
          set: { status: sql`excluded.status`, note: sql`excluded.note`, markedBy: auth.adminId, markedAt: now },
        }),
    );
  }
  if (clear.length) stmts.push(db.delete(attendance).where(and(eq(attendance.date, date), inArray(attendance.studentId, clear))));
  await db.batch(stmts as [BatchItem<"pg">, ...BatchItem<"pg">[]]);
  // Tidy: a row can never be left with neither a mark nor a note.
  await db.delete(attendance).where(and(eq(attendance.date, date), isNull(attendance.status), isNull(attendance.note)));

  return NextResponse.json({ saved: keep.length, cleared: clear.length, date });
}
