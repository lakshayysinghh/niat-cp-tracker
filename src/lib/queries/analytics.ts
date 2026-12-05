import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { attendance, contests, homeworkScores, participations, students } from "@/db/schema";
import { shiftDate, todayIst } from "@/lib/attendance";
import { listColumns } from "@/lib/homework";

/**
 * Batch analytics (one batch, optional time range). Everything is computed from data the
 * dashboard already stores; small enough (≤ 500 students) to aggregate in memory.
 */

export const RANGES = { "30": 30, "90": 90, all: null } as const;
export type RangeKey = keyof typeof RANGES;

const PROBLEM_KEY = sql`coalesce(cf_contest_id::text, problem_name) || '/' || problem_index`;
const rowsOf = <T,>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null);

const RATING_BUCKETS: Array<[string, (r: number | null) => boolean]> = [
  ["Unrated", (r) => r == null],
  ["< 800", (r) => r != null && r < 800],
  ["800–999", (r) => r != null && r >= 800 && r < 1000],
  ["1000–1199", (r) => r != null && r >= 1000 && r < 1200],
  ["1200–1399", (r) => r != null && r >= 1200 && r < 1400],
  ["1400–1599", (r) => r != null && r >= 1400 && r < 1600],
  ["1600+", (r) => r != null && r >= 1600],
];

export async function getAnalytics(batchId: string, range: RangeKey) {
  const days = RANGES[range];
  const today = todayIst();
  const sinceDate = days ? shiftDate(today, -days) : null;
  const since = sinceDate ? new Date(sinceDate + "T00:00:00+05:30") : null;

  const roster = await db
    .select({ id: students.id, niatId: students.niatId, name: students.name, college: students.college, rating: students.cfRating, cfHandle: students.cfHandle })
    .from(students)
    .where(eq(students.batchId, batchId))
    .orderBy(asc(students.name));
  const ids = roster.map((s) => s.id);
  const n = roster.length;

  // ---------- contests (this batch, synced, in range)
  const contestRows = await db
    .select({ id: contests.id, title: contests.title, startsAt: contests.startsAt, problemCount: contests.problemCount })
    .from(contests)
    .where(and(eq(contests.batchId, batchId), isNotNull(contests.lastSyncedAt), since ? gte(contests.startsAt, since) : undefined))
    .orderBy(asc(contests.startsAt));
  const parts = contestRows.length && ids.length
    ? await db.select().from(participations).where(and(inArray(participations.contestId, contestRows.map((c) => c.id)), inArray(participations.studentId, ids)))
    : [];
  const contestTrend = contestRows.map((c) => {
    const ps = parts.filter((p) => p.contestId === c.id);
    const live = ps.filter((p) => p.kind === "LIVE");
    const base = ps.reduce((a, p) => a + c.problemCount - p.solvedLive - p.solvedVirtual, 0);
    return {
      id: c.id,
      title: c.title,
      date: c.startsAt ? c.startsAt.toISOString().slice(0, 10) : null,
      liveAttendancePct: pct(live.length, n) ?? 0,
      avgSolvedLive: live.length ? Math.round((live.reduce((a, p) => a + p.solvedLive, 0) / live.length) * 10) / 10 : 0,
      problemCount: c.problemCount,
      upsolveRatePct: pct(ps.reduce((a, p) => a + p.upsolved, 0), base) ?? 0,
    };
  });
  const liveByStudent = new Map<string, number>();
  for (const p of parts) if (p.kind === "LIVE") liveByStudent.set(p.studentId, (liveByStudent.get(p.studentId) ?? 0) + 1);

  // ---------- class attendance (days with any mark, in range)
  const att = ids.length
    ? await db
        .select({ studentId: attendance.studentId, date: attendance.date, status: attendance.status })
        .from(attendance)
        .where(and(inArray(attendance.studentId, ids), isNotNull(attendance.status), sinceDate ? gte(attendance.date, sinceDate) : undefined))
    : [];
  const classDays = [...new Set(att.map((a) => a.date))].sort();
  const presentByDay = new Map<string, number>();
  const presentByStudent = new Map<string, number>();
  for (const a of att) {
    if (a.status !== "PRESENT") continue;
    presentByDay.set(a.date, (presentByDay.get(a.date) ?? 0) + 1);
    presentByStudent.set(a.studentId, (presentByStudent.get(a.studentId) ?? 0) + 1);
  }
  const classTrend = classDays.map((d) => ({ date: d, presentPct: pct(presentByDay.get(d) ?? 0, n) ?? 0, present: presentByDay.get(d) ?? 0 }));

  // ---------- homework (all columns of the batch)
  const cols = await listColumns(batchId);
  const scores = cols.length && ids.length ? await db.select().from(homeworkScores).where(and(inArray(homeworkScores.columnId, cols.map((c) => c.id)), inArray(homeworkScores.studentId, ids))) : [];
  const homework = cols.map((c) => {
    const solved = scores.filter((s) => s.columnId === c.id).reduce((a, s) => a + Math.min(s.solved, c.problemCount), 0);
    return { id: c.id, title: c.title, completionPct: pct(solved, c.problemCount * n) ?? 0 };
  });
  const hwTotal = cols.reduce((a, c) => a + c.problemCount, 0);
  const hwByStudent = new Map<string, number>();
  for (const s of scores) {
    const c = cols.find((x) => x.id === s.columnId);
    if (c) hwByStudent.set(s.studentId, (hwByStudent.get(s.studentId) ?? 0) + Math.min(s.solved, c.problemCount));
  }

  // ---------- practice (new problems first solved per IST week, last 12 weeks; practice only)
  const weeklyRes = ids.length
    ? await db.execute(sql`
        with tracked as (select cf_contest_id from contests where batch_id = ${batchId}),
        first_ac as (
          select student_id, ${PROBLEM_KEY} as k, min(submitted_at) as first_at,
                 bool_or(coalesce(cf_contest_id in (select cf_contest_id from tracked), false)) as in_contest
          from submissions
          where verdict = 'OK' and student_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
          group by student_id, k
        )
        select to_char(date_trunc('week', first_at at time zone 'Asia/Kolkata'), 'YYYY-MM-DD') as week,
               count(*) filter (where not in_contest)::int as practice,
               count(distinct student_id) filter (where not in_contest)::int as students
        from first_ac where first_at >= now() - interval '12 weeks'
        group by 1 order by 1`)
    : [];
  const weeklyRows = new Map(rowsOf<{ week: string; practice: number; students: number }>(weeklyRes).map((r) => [r.week, r]));
  const monday = (() => {
    const t = new Date(today + "T00:00:00Z");
    return new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 86400000);
  })();
  const practiceWeeks = Array.from({ length: 12 }, (_, i) => {
    const key = new Date(monday.getTime() - (11 - i) * 7 * 86400000).toISOString().slice(0, 10);
    const r = weeklyRows.get(key);
    return { week: key, solved: r?.practice ?? 0, students: r?.students ?? 0 };
  });
  const last7Res = ids.length
    ? await db.execute(sql`
        with tracked as (select cf_contest_id from contests where batch_id = ${batchId}),
        first_ac as (
          select student_id, ${PROBLEM_KEY} as k, min(submitted_at) as first_at,
                 bool_or(coalesce(cf_contest_id in (select cf_contest_id from tracked), false)) as in_contest
          from submissions where verdict = 'OK' and student_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
          group by student_id, k
        )
        select count(*) filter (where not in_contest and first_at >= now() - interval '7 days')::int as solved,
               count(distinct student_id) filter (where not in_contest and first_at >= now() - interval '7 days')::int as students
        from first_ac`)
    : [];
  const last7 = rowsOf<{ solved: number; students: number }>(last7Res)[0] ?? { solved: 0, students: 0 };

  // ---------- rating: distribution + 30-day change
  const ratingDistribution = RATING_BUCKETS.map(([label, test]) => ({ label, students: roster.filter((s) => test(s.rating)).length }));
  const oldRes = ids.length
    ? await db.execute(sql`
        select distinct on (student_id) student_id, rating from rating_snapshots
        where student_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) and taken_on <= (now() at time zone 'Asia/Kolkata')::date - 30
        order by student_id, taken_on desc`)
    : [];
  const rating30 = new Map(rowsOf<{ student_id: string; rating: number | null }>(oldRes).map((r) => [r.student_id, r.rating]));

  // ---------- per student
  const perStudent = roster.map((s) => {
    const classPct = classDays.length ? pct(presentByStudent.get(s.id) ?? 0, classDays.length) : null;
    const contestPct = contestRows.length ? pct(liveByStudent.get(s.id) ?? 0, contestRows.length) : null;
    const hwPct = hwTotal ? pct(hwByStudent.get(s.id) ?? 0, hwTotal) : null;
    const before = rating30.get(s.id);
    return { ...s, classPct, contestPct, hwPct, ratingChange: s.rating != null && before != null ? s.rating - before : null };
  });

  // ---------- colleges
  const colleges = [...new Set(roster.map((s) => s.college ?? "—"))]
    .map((college) => {
      const g = perStudent.filter((s) => (s.college ?? "—") === college);
      const mean = (f: (x: (typeof g)[number]) => number | null) => {
        const v = avg(g.map(f).filter((x): x is number => x != null));
        return v == null ? null : Math.round(v);
      };
      return { college, students: g.length, classPct: mean((x) => x.classPct), contestPct: mean((x) => x.contestPct), hwPct: mean((x) => x.hwPct), rating: mean((x) => x.rating) };
    })
    .sort((a, b) => b.students - a.students || a.college.localeCompare(b.college));

  const meanOf = (f: (x: (typeof perStudent)[number]) => number | null) => {
    const v = avg(perStudent.map(f).filter((x): x is number => x != null));
    return v == null ? null : Math.round(v);
  };

  return {
    range,
    sinceDate,
    students: n,
    kpis: {
      classAttendancePct: meanOf((x) => x.classPct),
      classDays: classDays.length,
      contestAttendancePct: contestRows.length ? pct(parts.filter((p) => p.kind === "LIVE").length, contestRows.length * n) : null,
      contests: contestRows.length,
      homeworkPct: hwTotal && n ? pct([...hwByStudent.values()].reduce((a, b) => a + b, 0), hwTotal * n) : null,
      homeworkColumns: cols.length,
      practiceSolved7: last7.solved,
      practisers7: last7.students,
    },
    contestTrend,
    classTrend,
    homework,
    practiceWeeks,
    ratingDistribution,
    colleges,
    improvers: perStudent
      .filter((s) => s.ratingChange != null && s.ratingChange > 0)
      .sort((a, b) => (b.ratingChange ?? 0) - (a.ratingChange ?? 0))
      .slice(0, 5),
    lowestAttendance: perStudent
      .filter((s) => s.classPct != null)
      .sort((a, b) => (a.classPct ?? 0) - (b.classPct ?? 0) || (a.contestPct ?? 0) - (b.contestPct ?? 0))
      .slice(0, 5),
  };
}

export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;
