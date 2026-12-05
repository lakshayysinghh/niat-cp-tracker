import { inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { attendance, students } from "@/db/schema";
import { isValidDate, todayIst } from "@/lib/attendance";
import { requireApiSession } from "@/lib/auth";
import { jsonError } from "@/lib/http";

const body = z.object({
  date: z.string(),
  marks: z
    .array(z.object({ studentId: z.uuid(), status: z.enum(["PRESENT", "ABSENT"]) }))
    .min(1, "Nothing to save")
    .max(2000),
});

/**
 * PUT /api/attendance { date: "YYYY-MM-DD", marks: [{ studentId, status }] }
 * Saves the day's marks in one statement (upsert per student). -> { saved, date }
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
  if (ids.length !== marks.length) return jsonError(400, "DUPLICATE_STUDENT", "Each student can be marked once per save");
  const found = await db.select({ id: students.id }).from(students).where(inArray(students.id, ids));
  if (found.length !== ids.length) return jsonError(400, "UNKNOWN_STUDENT", "Some students no longer exist; reload the page");

  const now = new Date();
  await db
    .insert(attendance)
    .values(marks.map((m) => ({ studentId: m.studentId, date, status: m.status, markedBy: auth.adminId, markedAt: now })))
    .onConflictDoUpdate({
      target: [attendance.studentId, attendance.date],
      set: { status: sql`excluded.status`, markedBy: auth.adminId, markedAt: now },
    });
  return NextResponse.json({ saved: marks.length, date });
}
