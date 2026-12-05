import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db";
import { attendance, batches, students } from "@/db/schema";
import { normalizeHandle } from "@/lib/csv";
import type { Mark } from "@/lib/attendance";
import { parseAttendanceSheet } from "@/lib/attendance-csv";

/**
 * Attendance sheet import into one batch. Plan = read-only preview; commit = one atomic batch.
 * Students are matched by mobile number, then NIAT ID, then handle, then name.
 * The sheet overwrites marks and remarks it HAS; blank cells / blank reasons never wipe
 * anything already in the dashboard.
 */

const nameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface AttendancePreview {
  batchName: string;
  dates: Array<{ date: string; present: number; absent: number; notes: number }>;
  matched: Array<{ row: number; niatId: string; name: string | null; by: "phone" | "niat" | "handle" | "name" }>;
  unmatched: Array<{ row: number; name: string | null; phone: string | null; reason: string }>;
  rowWarnings: Array<{ row: number; name: string | null; warning: string }>;
  warnings: string[];
  marks: { new: number; changed: number; same: number };
  notes: number;
  /** The sheet as it will be saved: one entry per data row, in sheet order. */
  rows: PreviewRow[];
}

export type CellChange = "new" | "changed" | "same";
export interface PreviewRow {
  row: number;
  name: string | null;
  niatId: string | null;
  matched: boolean;
  days: Record<string, { status: Mark | null; note: string | null; change: CellChange | null; was: Mark | null }>;
}

type Plan =
  | { ok: false; error: string }
  | { ok: true; preview: AttendancePreview; write: Array<{ studentId: string; date: string; status: Mark | null; note: string | null }> };

export async function planAttendanceImport(text: string, batchId: string, today: string): Promise<Plan> {
  const parsed = parseAttendanceSheet(text, today);
  if (!parsed.ok) return parsed;

  const [[batch], all] = await Promise.all([
    db.select({ name: batches.name }).from(batches).where(eq(batches.id, batchId)),
    db
      .select({ id: students.id, batchId: students.batchId, niatId: students.niatId, name: students.name, phone: students.phone, handleLower: students.handleLower, enteredHandle: students.enteredHandle })
      .from(students),
  ]);
  if (!batch) return { ok: false, error: "That batch does not exist" };
  const batchNames = new Map((await db.select({ id: batches.id, name: batches.name }).from(batches)).map((b) => [b.id, b.name]));

  const inBatch = all.filter((s) => s.batchId === batchId);
  const byPhone = new Map(inBatch.map((s) => [s.phone, s]));
  const byNiat = new Map(inBatch.map((s) => [s.niatId, s]));
  const byHandle = new Map<string, (typeof inBatch)[number]>();
  for (const s of inBatch) {
    byHandle.set(s.handleLower, s);
    const t = normalizeHandle(s.enteredHandle);
    if (t.ok) byHandle.set(t.handle.toLowerCase(), s);
  }
  const nameCounts = new Map<string, number>();
  for (const s of inBatch) if (s.name) nameCounts.set(nameKey(s.name), (nameCounts.get(nameKey(s.name)) ?? 0) + 1);
  const byName = new Map(inBatch.filter((s) => s.name && nameCounts.get(nameKey(s.name)) === 1).map((s) => [nameKey(s.name!), s]));
  const elsewhere = new Map(all.filter((s) => s.batchId !== batchId).map((s) => [s.phone, s]));

  const preview: AttendancePreview = {
    batchName: batch.name,
    dates: parsed.dates.map((date) => ({ date, present: 0, absent: 0, notes: 0 })),
    matched: [],
    unmatched: [],
    rowWarnings: [],
    warnings: parsed.warnings,
    marks: { new: 0, changed: 0, same: 0 },
    notes: 0,
    rows: [],
  };
  const gridRows: Array<{ studentId: string | null; out: PreviewRow }> = [];
  const toGrid = (r: (typeof parsed.rows)[number], studentId: string | null, niatId: string | null, name: string | null) => {
    const days: PreviewRow["days"] = {};
    for (const [date, v] of Object.entries(r.days)) days[date] = { status: v.status, note: v.note, change: null, was: null };
    const out: PreviewRow = { row: r.row, name: r.name ?? name, niatId, matched: studentId !== null, days };
    gridRows.push({ studentId, out });
    preview.rows.push(out);
  };
  const dateStat = new Map(preview.dates.map((d) => [d.date, d]));
  const write: Extract<Plan, { ok: true }>["write"] = [];
  const seen = new Map<string, number>();

  for (const r of parsed.rows) {
    let s: (typeof inBatch)[number] | undefined;
    let by: "phone" | "niat" | "handle" | "name" = "phone";
    if (r.phone) s = byPhone.get(r.phone);
    if (!s && r.niatId) [s, by] = [byNiat.get(r.niatId), "niat"];
    if (!s && r.handle) [s, by] = [byHandle.get(r.handle.toLowerCase()), "handle"];
    if (!s && r.name) [s, by] = [byName.get(nameKey(r.name)), "name"];
    if (!s) {
      const other = r.phone ? elsewhere.get(r.phone) : undefined;
      preview.unmatched.push({
        row: r.row,
        name: r.name,
        phone: r.phone,
        reason: other ? `This phone belongs to ${other.niatId} in ${batchNames.get(other.batchId) ?? "another batch"}` : `Not in ${batch.name} (no matching mobile, NIAT ID, handle or unique name)`,
      });
      toGrid(r, null, r.niatId, null);
      continue;
    }
    const first = seen.get(s.id);
    if (first !== undefined) {
      preview.unmatched.push({ row: r.row, name: r.name, phone: r.phone, reason: `Same student as row ${first}; this row is skipped` });
      toGrid(r, null, s.niatId, s.name);
      continue;
    }
    seen.set(s.id, r.row);
    toGrid(r, s.id, s.niatId, s.name);
    preview.matched.push({ row: r.row, niatId: s.niatId, name: s.name, by });
    for (const w of r.warnings) preview.rowWarnings.push({ row: r.row, name: r.name ?? s.name, warning: w });
    for (const [date, v] of Object.entries(r.days)) {
      write.push({ studentId: s.id, date, status: v.status, note: v.note });
      const st = dateStat.get(date);
      if (st) {
        if (v.status === "PRESENT") st.present++;
        else if (v.status === "ABSENT") st.absent++;
        if (v.note) st.notes++;
      }
      if (v.note) preview.notes++;
    }
  }

  // How many marks are new / changed / already the same.
  if (write.length) {
    const existing = await db
      .select({ studentId: attendance.studentId, date: attendance.date, status: attendance.status })
      .from(attendance)
      .where(and(inArray(attendance.studentId, [...seen.keys()]), inArray(attendance.date, parsed.dates)));
    const cur = new Map(existing.map((e) => [`${e.studentId}|${e.date}`, e.status]));
    for (const w of write) {
      if (!w.status) continue;
      const k = `${w.studentId}|${w.date}`;
      if (!cur.has(k) || cur.get(k) === null) preview.marks.new++;
      else if (cur.get(k) === w.status) preview.marks.same++;
      else preview.marks.changed++;
    }
    for (const { studentId, out } of gridRows) {
      if (!studentId) continue;
      for (const [date, c] of Object.entries(out.days)) {
        const was = cur.get(`${studentId}|${date}`) ?? null;
        c.was = was;
        if (c.status) c.change = was === null ? "new" : was === c.status ? "same" : "changed";
      }
    }
  }
  return { ok: true, preview, write };
}

export async function commitAttendanceImport(plan: Extract<Plan, { ok: true }>, adminId: string) {
  const now = new Date();
  const stmts: BatchItem<"pg">[] = [];
  for (let i = 0; i < plan.write.length; i += 1000) {
    stmts.push(
      db
        .insert(attendance)
        .values(plan.write.slice(i, i + 1000).map((w) => ({ ...w, markedBy: adminId, markedAt: now })))
        .onConflictDoUpdate({
          target: [attendance.studentId, attendance.date],
          // A blank cell or reason in the sheet never wipes what is already saved.
          set: {
            status: sql`coalesce(excluded.status, ${attendance.status})`,
            note: sql`coalesce(excluded.note, ${attendance.note})`,
            markedBy: adminId,
            markedAt: now,
          },
        }),
    );
  }
  if (stmts.length) await db.batch(stmts as [BatchItem<"pg">, ...BatchItem<"pg">[]]);
  return {
    students: plan.preview.matched.length,
    days: plan.preview.dates.length,
    marks: plan.preview.marks.new + plan.preview.marks.changed + plan.preview.marks.same,
    notes: plan.preview.notes,
    unmatched: plan.preview.unmatched.length,
  };
}
