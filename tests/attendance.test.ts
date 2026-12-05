import { describe, expect, it } from "vitest";
import {
  attendanceSummary,
  changesToSave,
  dayLabel,
  effectiveMark,
  isValidDate,
  markAll,
  resolveDate,
  savedCounts,
  setMark,
  shiftDate,
  todayIst,
} from "@/lib/attendance";

describe("dates", () => {
  it("todayIst uses IST, not UTC", () => {
    expect(todayIst(new Date("2026-12-04T19:00:00Z"))).toBe("2026-12-05"); // 00:30 IST
    expect(todayIst(new Date("2026-12-04T18:00:00Z"))).toBe("2026-12-04"); // 23:30 IST
  });
  it("validates real dates only", () => {
    expect(isValidDate("2026-12-05")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("05-12-2026")).toBe(false);
  });
  it("shifts across month and year boundaries", () => {
    expect(shiftDate("2026-12-01", -1)).toBe("2026-11-30");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("resolveDate falls back to today and blocks the future", () => {
    expect(resolveDate(undefined, "2026-12-05")).toBe("2026-12-05");
    expect(resolveDate("nonsense", "2026-12-05")).toBe("2026-12-05");
    expect(resolveDate("2026-12-09", "2026-12-05")).toBe("2026-12-05");
    expect(resolveDate("2026-11-20", "2026-12-05")).toBe("2026-11-20");
  });
  it("labels today, yesterday and older days", () => {
    expect(dayLabel("2026-12-05", "2026-12-05")).toBe("Today, Sat 5 Dec");
    expect(dayLabel("2026-12-04", "2026-12-05")).toBe("Yesterday, Fri 4 Dec");
    expect(dayLabel("2026-11-20", "2026-12-05")).toBe("Fri 20 Nov");
    expect(dayLabel("2025-12-20", "2026-12-05")).toBe("Sat 20 Dec 2025");
  });
});

describe("marking", () => {
  const ids = ["a", "b", "c", "d"];
  const saved = { a: "PRESENT", b: "ABSENT" } as const;

  it("an unsaved change wins over the saved mark; unmarked is null", () => {
    expect(effectiveMark("a", saved, { a: "ABSENT" })).toBe("ABSENT");
    expect(effectiveMark("b", saved, {})).toBe("ABSENT");
    expect(effectiveMark("c", saved, {})).toBeNull();
  });

  it("filter counts use saved marks; everyone else is Not marked", () => {
    expect(savedCounts(ids, saved)).toEqual({ all: 4, present: 1, absent: 1, notMarked: 2 });
  });

  it("choosing the saved mark again drops the pending change", () => {
    let p = setMark("a", "ABSENT", saved, {});
    expect(p).toEqual({ a: "ABSENT" });
    p = setMark("a", "PRESENT", saved, p);
    expect(p).toEqual({});
  });

  it("mark all skips students already saved with that mark", () => {
    expect(markAll(ids, "PRESENT", saved, { b: "PRESENT" })).toEqual({ b: "PRESENT", c: "PRESENT", d: "PRESENT" });
    expect(markAll(ids, "ABSENT", saved, { b: "PRESENT" })).toEqual({ a: "ABSENT", c: "ABSENT", d: "ABSENT" });
  });

  it("only real differences are saved", () => {
    expect(changesToSave(saved, { a: "PRESENT", b: "PRESENT", c: "ABSENT" })).toEqual([
      { studentId: "b", status: "PRESENT" },
      { studentId: "c", status: "ABSENT" },
    ]);
  });
});

describe("attendanceSummary (Not marked counts as Absent)", () => {
  it("counts present days over class days", () => {
    const s = attendanceSummary(["2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02"], new Set(["2026-12-05", "2026-12-03", "2026-12-03"]));
    expect(s).toEqual({ classDays: 4, present: 2, absent: 2, pct: 50, missed: ["2026-12-04", "2026-12-02"] });
  });
  it("no class days -> no percentage", () => {
    expect(attendanceSummary([], new Set()).pct).toBeNull();
  });
});

describe("remarks", () => {
  const saved = { a: "PRESENT" } as const;
  const notes = { b: "sick" };

  it("unsaved text wins; empty when none", async () => {
    const { effectiveNote } = await import("@/lib/attendance");
    expect(effectiveNote("b", notes, {})).toBe("sick");
    expect(effectiveNote("b", notes, { b: "sick, informed" })).toBe("sick, informed");
    expect(effectiveNote("c", notes, {})).toBe("");
  });

  it("typing the saved text back drops the change; long text is capped", async () => {
    const { setNote, NOTE_MAX } = await import("@/lib/attendance");
    let p = setNote("b", "fever", notes, {});
    expect(p).toEqual({ b: "fever" });
    p = setNote("b", " sick ", notes, p);
    expect(p).toEqual({});
    expect(setNote("c", "x".repeat(NOTE_MAX + 50), notes, {}).c).toHaveLength(NOTE_MAX);
  });

  it("rowChanges sends the whole row, so a note never wipes a mark (and vice versa)", async () => {
    const { rowChanges } = await import("@/lib/attendance");
    expect(rowChanges(saved, {}, notes, { a: "late by 10 min" })).toEqual([{ studentId: "a", status: "PRESENT", note: "late by 10 min" }]);
    expect(rowChanges(saved, { b: "ABSENT" }, notes, {})).toEqual([{ studentId: "b", status: "ABSENT", note: "sick" }]);
    // a remark on an unmarked student: status stays null
    expect(rowChanges(saved, {}, notes, { c: "informed in advance" })).toEqual([{ studentId: "c", status: null, note: "informed in advance" }]);
    // clearing a note
    expect(rowChanges(saved, {}, notes, { b: "   " })).toEqual([{ studentId: "b", status: null, note: null }]);
    // whitespace-only edits are not changes
    expect(rowChanges(saved, {}, notes, { b: "sick " })).toEqual([]);
  });
});
