/**
 * Class attendance logic (pure, unit-tested). One mark per student per IST day.
 * A student with no saved mark is "Not marked", and Not marked counts as Absent in
 * every summary, so admins only need to mark who was present.
 */

export type Mark = "PRESENT" | "ABSENT";
export type Marks = Readonly<Record<string, Mark>>;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today in IST as YYYY-MM-DD. */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function isValidDate(iso: string): boolean {
  if (!DATE_RE.test(iso)) return false;
  const d = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** iso ± days. */
export function shiftDate(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A requested date, or today if missing/invalid; never later than today. */
export function resolveDate(requested: string | null | undefined, today: string): string {
  if (!requested || !isValidDate(requested)) return today;
  return requested > today ? today : requested;
}

/** "Today, Sat 5 Dec" / "Yesterday, Fri 4 Dec" / "Thu 3 Dec 2026". */
export function dayLabel(iso: string, today: string): string {
  const d = new Date(iso + "T00:00:00Z");
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  const base = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: sameYear ? undefined : "numeric", timeZone: "UTC" }).format(d).replace(",", "");
  if (iso === today) return `Today, ${base}`;
  if (iso === shiftDate(today, -1)) return `Yesterday, ${base}`;
  return base;
}

/** What a row shows: an unsaved change wins over the saved mark. */
export function effectiveMark(studentId: string, saved: Marks, pending: Marks): Mark | null {
  return pending[studentId] ?? saved[studentId] ?? null;
}

/** Filter-tab counts use the SAVED marks (a row you change stays listed until you save). */
export function savedCounts(studentIds: readonly string[], saved: Marks) {
  let present = 0;
  let absent = 0;
  for (const id of studentIds) {
    if (saved[id] === "PRESENT") present++;
    else if (saved[id] === "ABSENT") absent++;
  }
  return { all: studentIds.length, present, absent, notMarked: studentIds.length - present - absent };
}

/** Pending entries that actually differ from what is saved. */
export function changesToSave(saved: Marks, pending: Marks): Array<{ studentId: string; status: Mark }> {
  return Object.entries(pending)
    .filter(([id, m]) => saved[id] !== m)
    .map(([studentId, status]) => ({ studentId, status }));
}

/** Set every listed student to one mark (Mark all present / absent), skipping no-ops. */
export function markAll(studentIds: readonly string[], mark: Mark, saved: Marks, pending: Marks): Record<string, Mark> {
  const next: Record<string, Mark> = { ...pending };
  for (const id of studentIds) {
    if (saved[id] === mark) delete next[id];
    else next[id] = mark;
  }
  return next;
}

/** Toggle one student; choosing the saved mark again simply drops the pending change. */
export function setMark(studentId: string, mark: Mark, saved: Marks, pending: Marks): Record<string, Mark> {
  const next: Record<string, Mark> = { ...pending };
  if (saved[studentId] === mark) delete next[studentId];
  else next[studentId] = mark;
  return next;
}

/**
 * A student's class attendance. Class days = days on which attendance was taken for
 * their batch; a day they were not marked on counts as Absent.
 */
export function attendanceSummary(classDays: readonly string[], presentDays: ReadonlySet<string>) {
  const present = classDays.filter((d) => presentDays.has(d)).length;
  const missed = classDays.filter((d) => !presentDays.has(d));
  return {
    classDays: classDays.length,
    present,
    absent: classDays.length - present,
    pct: classDays.length ? Math.round((present / classDays.length) * 100) : null,
    missed, // in the order given (newest first if classDays is)
  };
}

// ---------------------------------------------------------------- remarks (reason per student per day)

export type Notes = Readonly<Record<string, string>>;
export const NOTE_MAX = 300;

/** What a remark box shows: unsaved text wins over the saved note. */
export function effectiveNote(studentId: string, savedNotes: Notes, pendingNotes: Notes): string {
  return pendingNotes[studentId] ?? savedNotes[studentId] ?? "";
}

/** Edit a remark; typing back the saved text simply drops the pending change. */
export function setNote(studentId: string, text: string, savedNotes: Notes, pendingNotes: Notes): Record<string, string> {
  const next: Record<string, string> = { ...pendingNotes };
  if (text.trim() === (savedNotes[studentId] ?? "").trim()) delete next[studentId];
  else next[studentId] = text.slice(0, NOTE_MAX);
  return next;
}

export interface RowChange {
  studentId: string;
  /** final mark; null = not marked */
  status: Mark | null;
  /** final remark; null = none */
  note: string | null;
}

/**
 * Full final state of every student whose mark or remark changed. Sending the whole row
 * (not just the changed field) means a save can never wipe the other half.
 */
export function rowChanges(saved: Marks, pending: Marks, savedNotes: Notes, pendingNotes: Notes): RowChange[] {
  const ids = new Set([...Object.keys(pending), ...Object.keys(pendingNotes)]);
  const out: RowChange[] = [];
  for (const studentId of ids) {
    const status = pending[studentId] ?? saved[studentId] ?? null;
    const note = (pendingNotes[studentId] ?? savedNotes[studentId] ?? "").trim() || null;
    const was = { status: saved[studentId] ?? null, note: (savedNotes[studentId] ?? "").trim() || null };
    if (status !== was.status || note !== was.note) out.push({ studentId, status, note });
  }
  return out;
}
