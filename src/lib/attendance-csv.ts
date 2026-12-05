import Papa from "papaparse";
import { normalizeHandle, normalizeNiatId } from "./csv";
import { normalizePhone } from "./phone";
import type { Mark } from "./attendance";

/**
 * Attendance sheet parser (the team's Google Sheet export). Pure, unit-tested.
 *
 *   No | Name | College Name | Mobile No. | 03/08/2026 | 05/08/2026 | … | 14/08/2026 | Reasons | 15/08/2026 | Reasons | …
 *
 * - Every date header (DD/MM/YYYY, D-M-YY, YYYY-MM-DD…) is one attendance day.
 * - Cells: Present / Absent (also P / A, Yes / No, ✓ / ✗); blank, "-" or #N/A = not marked.
 * - A "Reasons" (or Remarks / Notes) column is the remark for the date column just before it.
 * - The same date twice (e.g. two sessions) merges to one day: Present if present in either.
 */

export const MAX_BYTES = 2_000_000;

type Identity = "name" | "phone" | "college" | "niat" | "handle" | "srno";

const ALIASES: Record<Identity, readonly string[]> = {
  name: ["name", "student name", "full name", "student"],
  phone: ["mobile no", "mobile no.", "mobile", "mobile number", "phone", "phone no", "phone number", "contact", "contact number"],
  college: ["college name", "college", "institute", "university", "campus"],
  niat: ["niat id", "niatid", "niat", "student id", "roll no", "roll number"],
  handle: ["codeforces username", "cf handle", "codeforces handle", "handle", "cf link", "codeforces"],
  srno: ["no", "no.", "sr no", "sr. no", "sr no.", "s no", "s.no", "sno", "#", "serial no"],
};
const norm = (s: string) => s.replace(/^﻿/, "").trim().toLowerCase().replace(/[\s_]+/g, " ");
const REASON_RE = /^(reasons?|remarks?|notes?|comments?)\b/i;
const EMPTY = new Set(["", "-", "—", "–", "#n/a", "n/a", "na", "nil"]);
const PRESENT = new Set(["present", "p", "yes", "y", "1", "✓", "✔", "true", "attended"]);
const ABSENT = new Set(["absent", "a", "no", "n", "0", "✗", "✘", "x", "false"]);

/** "03/08/2026", "3-8-26", "2026-08-03" -> "2026-08-03" (day first). Null if not a real date. */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "Sep", "sept", "September" -> 9; anything else -> 0. */
const monthNo = (s: string) => {
  const k = s.toLowerCase();
  return k.length >= 3 ? MONTHS.findIndex((mn) => mn.startsWith(k)) + 1 : 0;
};

// Also month names: "23-Sep-2026", "4 Dec 2026", "Sep 23, 2026".
export function parseSheetDate(raw: string): string | null {
  const v = raw.trim();
  let y: number, m: number, d: number;
  let mt = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
  let named: RegExpExecArray | null;
  if (mt) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((named = /^(\d{1,2})(?:st|nd|rd|th)?[-/. ]+([A-Za-z]{3,9})\.?[-/., ]+(\d{2}|\d{4})$/.exec(v))) {
    // "23-Sep-2026", "4 Dec 2026"
    [d, m, y] = [Number(named[1]), monthNo(named[2]), Number(named[3])];
    if (!m) return null;
    if (y < 100) y += 2000;
  } else if ((named = /^([A-Za-z]{3,9})\.?[-/ ]+(\d{1,2})(?:st|nd|rd|th)?[-/., ]+(\d{2}|\d{4})$/.exec(v))) {
    // "Sep 23, 2026"
    [m, d, y] = [monthNo(named[1]), Number(named[2]), Number(named[3])];
    if (!m) return null;
    if (y < 100) y += 2000;
  } else {
    mt = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(v);
    if (!mt) return null;
    [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
    if (y < 100) y += 2000;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export function parseMark(raw: string): { ok: true; value: Mark | null } | { ok: false } {
  const v = raw.trim().toLowerCase();
  if (EMPTY.has(v)) return { ok: true, value: null };
  if (PRESENT.has(v)) return { ok: true, value: "PRESENT" };
  if (ABSENT.has(v)) return { ok: true, value: "ABSENT" };
  return { ok: false };
}

export interface SheetRow {
  row: number;
  name: string | null;
  phone: string | null; // normalised +91…
  niatId: string | null;
  handle: string | null;
  college: string | null;
  /** date -> final mark / note after merging duplicate date columns */
  days: Record<string, { status: Mark | null; note: string | null }>;
  warnings: string[];
}

export type SheetParse =
  | { ok: true; dates: string[]; rows: SheetRow[]; warnings: string[] }
  | { ok: false; error: string };

export function parseAttendanceSheet(text: string, today: string): SheetParse {
  if (new TextEncoder().encode(text).length > MAX_BYTES) return { ok: false, error: "File is larger than 2 MB" };
  const table = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: false }).data.filter(Array.isArray);

  // Header = first row (within 10) with an identity column and at least one date column.
  let headerIdx = -1;
  for (let i = 0; i < Math.min(10, table.length); i++) {
    const cells = table[i].map((c) => String(c ?? ""));
    const hasId = cells.some((c) => ["name", "phone", "niat", "handle"].some((f) => ALIASES[f as Identity].includes(norm(c))));
    if (hasId && cells.some((c) => parseSheetDate(c))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    return { ok: false, error: 'Could not find the header row. It needs a "Name" or "Mobile No." column and at least one date column like 03/08/2026.' };
  }

  const header = table[headerIdx].map((c) => String(c ?? "").trim());
  const warnings: string[] = [];
  const col: Partial<Record<Identity, number>> = {};
  const dateCols: Array<{ index: number; date: string; reasonIndex: number | null }> = [];
  header.forEach((h, i) => {
    const date = parseSheetDate(h);
    if (date) {
      if (date > today) {
        warnings.push(`Column “${h}” is in the future; skipped`);
        return;
      }
      dateCols.push({ index: i, date, reasonIndex: null });
      return;
    }
    if (REASON_RE.test(h)) {
      // Attach to the nearest date column on the left.
      let j = i - 1;
      while (j >= 0 && !parseSheetDate(header[j]) && !REASON_RE.test(header[j])) j--;
      const target = j >= 0 ? dateCols.find((d) => d.index === j) : undefined;
      if (target && target.reasonIndex === null) target.reasonIndex = i;
      else warnings.push(`“${h}” in column ${i + 1} has no date column before it; ignored`);
      return;
    }
    for (const f of Object.keys(ALIASES) as Identity[]) {
      if (col[f] === undefined && ALIASES[f].includes(norm(h))) {
        col[f] = i;
        break;
      }
    }
  });
  if (col.name === undefined && col.phone === undefined && col.niat === undefined && col.handle === undefined) {
    return { ok: false, error: 'No "Name", "Mobile No.", NIAT ID or handle column to match students by.' };
  }
  const counts = new Map<string, number>();
  for (const d of dateCols) counts.set(d.date, (counts.get(d.date) ?? 0) + 1);
  for (const [date, c] of counts) if (c > 1) warnings.push(`${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)} appears ${c} times (two sessions?): counted as one day, Present if present in either`);

  const cell = (r: string[], i: number | undefined) => (i === undefined ? "" : String(r[i] ?? "").trim());
  const rows: SheetRow[] = [];
  table.slice(headerIdx + 1).forEach((r, k) => {
    const rowNo = headerIdx + 2 + k;
    if (r.every((c) => !String(c ?? "").trim())) return;
    const rowWarnings: string[] = [];
    const phone = cell(r, col.phone) ? normalizePhone(cell(r, col.phone)) : null;
    const niat = cell(r, col.niat) ? normalizeNiatId(cell(r, col.niat)) : null;
    const handle = cell(r, col.handle) ? normalizeHandle(cell(r, col.handle)) : null;

    const days: SheetRow["days"] = {};
    for (const dc of dateCols) {
      const raw = cell(r, dc.index);
      const m = parseMark(raw);
      let status: Mark | null = null;
      if (m.ok) status = m.value;
      else rowWarnings.push(`${dc.date.slice(8, 10)}/${dc.date.slice(5, 7)}: “${raw}” is not Present / Absent (skipped)`);
      const reason = dc.reasonIndex !== null ? cell(r, dc.reasonIndex) : "";
      const note = reason && !EMPTY.has(reason.toLowerCase()) ? reason.slice(0, 300) : null;
      const prev = days[dc.date];
      if (!prev) days[dc.date] = { status, note };
      else {
        // Two sessions on one day: Present wins; notes are joined.
        prev.status = prev.status === "PRESENT" || status === "PRESENT" ? "PRESENT" : (prev.status ?? status);
        prev.note = [prev.note, note].filter(Boolean).join("; ").slice(0, 300) || null;
      }
    }
    for (const [d, v] of Object.entries(days)) if (v.status === null && v.note === null) delete days[d];

    rows.push({
      row: rowNo,
      name: cell(r, col.name) || null,
      phone: phone && phone.ok ? phone.phone : null,
      niatId: niat && niat.ok ? niat.niatId : null,
      handle: handle && handle.ok ? handle.handle : null,
      college: cell(r, col.college) || null,
      days,
      warnings: rowWarnings,
    });
  });

  return { ok: true, dates: [...counts.keys()].sort(), rows, warnings };
}
