import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAttendanceSheet, parseMark, parseSheetDate } from "@/lib/attendance-csv";

const TODAY = "2026-12-05";

describe("parseSheetDate (day first)", () => {
  it.each([
    ["03/08/2026", "2026-08-03"],
    ["3/8/2026", "2026-08-03"],
    ["03-08-26", "2026-08-03"],
    ["2026-08-03", "2026-08-03"],
    ["31/12/2026", "2026-12-31"],
    ["23-Sep-2026", "2026-09-23"],
    ["4-Dec-2026", "2026-12-04"],
    ["5 October 2026", "2026-10-05"],
    ["Sept 23, 2026", "2026-09-23"],
  ])("%s -> %s", (raw, iso) => expect(parseSheetDate(raw)).toBe(iso));
  it.each(["31/02/2026", "Reasons", "08/2026", "", "31-Sep-2026", "23-Foo-2026", "Notes 1, 2026"])("rejects %j", (raw) => expect(parseSheetDate(raw)).toBeNull());
});

describe("parseMark", () => {
  it.each(["Present", "present", " P ", "yes", "✓"])("%j = PRESENT", (v) => expect(parseMark(v)).toEqual({ ok: true, value: "PRESENT" }));
  it.each(["Absent", "A", "no", "✗"])("%j = ABSENT", (v) => expect(parseMark(v)).toEqual({ ok: true, value: "ABSENT" }));
  it.each(["", "-", "#N/A"])("%j = not marked", (v) => expect(parseMark(v)).toEqual({ ok: true, value: null }));
  it("rejects anything else", () => expect(parseMark("late").ok).toBe(false));
});

describe("parseAttendanceSheet (team sheet layout)", () => {
  const text = readFileSync(path.join(__dirname, "fixtures", "attendance-sheet-sample.csv"), "utf8");
  const r = parseAttendanceSheet(text, TODAY);
  if (!r.ok) throw new Error(r.error);
  const [a, b, c, d] = r.rows;

  it("finds every date once, including the duplicated 07/08", () => {
    expect(r.dates).toEqual(["2026-08-03", "2026-08-05", "2026-08-07", "2026-08-10", "2026-08-12", "2026-08-14", "2026-08-15", "2026-08-17", "2026-08-19"]);
    expect(r.warnings.join(" ")).toContain("07/08/2026 appears 2 times");
  });

  it("reads 4 students, skipping the blank row; normalises phones", () => {
    expect(r.rows.map((x) => x.phone)).toEqual(["+919000000001", "+919000000002", "+919000000003", "+919000000004"]);
    expect(a.name).toBe("Test Student A");
    expect(c.college).toBe("NIAT - KKH");
  });

  it("two sessions on one day: Present if present in either", () => {
    expect(a.days["2026-08-07"].status).toBe("PRESENT"); // Present + Absent
    expect(b.days["2026-08-07"].status).toBe("ABSENT"); // Absent + Absent
  });

  it("a Reasons column belongs to the date just before it", () => {
    expect(b.days["2026-08-14"]).toEqual({ status: "ABSENT", note: "Exams" });
    expect(b.days["2026-08-15"]).toEqual({ status: "ABSENT", note: "exams 17th & 18th" });
    expect(a.days["2026-08-17"]).toEqual({ status: "ABSENT", note: "Fever and Headache" });
    expect(c.days["2026-08-15"]).toEqual({ status: "ABSENT", note: "Switched off" });
    expect(a.days["2026-08-19"]).toEqual({ status: "PRESENT", note: null });
  });

  it("blank, - and #N/A stay not marked (no entry); bad values are skipped with a warning", () => {
    expect(c.days["2026-08-05"]).toBeUndefined();
    expect(d.days["2026-08-10"]).toBeUndefined();
    expect(d.days["2026-08-12"]).toBeUndefined();
    expect(d.days["2026-08-03"].status).toBe("PRESENT"); // "P"
    expect(d.days["2026-08-05"].status).toBe("ABSENT"); // "A"
    expect(d.days["2026-08-07"].status).toBe("PRESENT"); // "late" skipped, "Present" in the second 07/08 column
    expect(d.warnings).toEqual(["07/08: “late” is not Present / Absent (skipped)"]);
  });
});

describe("parseAttendanceSheet edge cases", () => {
  it("real sheet: named-month dates, blank-header summary columns, NA, multi-line quoted reasons", () => {
    const csv = [
      "No,Name,College Name,Mobile No.,17/08/2026,Reasons,23-Sep-2026,Reasons,,,4-Dec-2026,Reasons",
      '1,X,"Aurora\nuniversity",9000000001,Absent,"Mam I have exams\nfrom October 5 to 9",NA,,30,85.71%,Present,',
    ].join("\n");
    const r = parseAttendanceSheet(csv, TODAY);
    if (!r.ok) throw new Error(r.error);
    expect(r.dates).toEqual(["2026-08-17", "2026-09-23", "2026-12-04"]);
    expect(r.warnings).toEqual([]);
    const [x] = r.rows;
    expect(x.days["2026-08-17"]).toEqual({ status: "ABSENT", note: "Mam I have exams\nfrom October 5 to 9" });
    expect(x.days["2026-09-23"]).toBeUndefined();
    expect(x.days["2026-12-04"].status).toBe("PRESENT");
    expect(x.warnings).toEqual([]);
  });
  it("skips future date columns", () => {
    const r = parseAttendanceSheet("Name,Mobile No.,01/12/2026,25/12/2026\nX,9876543210,Present,Present", TODAY);
    if (!r.ok) throw new Error(r.error);
    expect(r.dates).toEqual(["2026-12-01"]);
    expect(r.warnings[0]).toContain("in the future");
  });
  it("needs a header with an identity column and a date", () => {
    expect(parseAttendanceSheet("Foo,Bar\n1,2", TODAY).ok).toBe(false);
  });
  it("a Reasons column with no date before it is ignored with a warning", () => {
    const r = parseAttendanceSheet("Name,Reasons,03/08/2026\nX,why,Present", TODAY);
    if (!r.ok) throw new Error(r.error);
    expect(r.warnings[0]).toContain("no date column before it");
  });
});
