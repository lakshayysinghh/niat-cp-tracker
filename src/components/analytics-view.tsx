"use client";

import Link from "next/link";
import { BarList, ColumnChart, TableView } from "@/components/charts";
import { EmptyState, Panel, Stat, stickyHead, tableScroll, td, th } from "@/components/ui-kit";
import type { Analytics } from "@/lib/queries/analytics";
import { cn } from "@/lib/utils";

const dm = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const p = (v: number | null) => (v == null ? "—" : `${v}%`);

/** Every Nth label so axis text never collides. */
const every = (count: number, max = 10) => Math.max(1, Math.ceil(count / max));

export function AnalyticsView({ a }: { a: Analytics }) {
  const k = a.kpis;
  const rangeText = a.sinceDate ? `since ${dm(a.sinceDate)}` : "all time";

  return (
    <div className="flex flex-col gap-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Students" value={a.students} />
        <Stat
          label="Class attendance"
          value={p(k.classAttendancePct)}
          tone={k.classAttendancePct != null && k.classAttendancePct < 75 ? "warn" : "default"}
          hint={k.classDays ? `${k.classDays} class day${k.classDays === 1 ? "" : "s"} ${rangeText}` : "not taken yet"}
        />
        <Stat label="Contest attendance" value={p(k.contestAttendancePct)} hint={k.contests ? `live, ${k.contests} contest${k.contests === 1 ? "" : "s"} ${rangeText}` : "no contests in range"} />
        <Stat label="Homework completion" value={p(k.homeworkPct)} hint={k.homeworkColumns ? `${k.homeworkColumns} sheets, all time` : "no homework imported"} />
        <Stat label="Practice solves · 7 d" value={k.practiceSolved7} hint="new problems outside group contests" />
        <Stat label="Practised this week" value={`${k.practisers7} / ${a.students}`} tone={a.students && k.practisers7 / a.students < 0.5 ? "warn" : "default"} hint="solved at least one new problem" />
      </div>

      {/* Contests */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Live attendance per contest" description={`Share of the batch that took part live · ${rangeText}`}>
          <div className="p-4">
            {a.contestTrend.length === 0 ? (
              <EmptyState title="No synced contests in this range" />
            ) : (
              <>
                <ColumnChart
                  ariaLabel="Live attendance per contest"
                  valueLabel="attended live"
                  max={100}
                  suffix="%"
                  labelEvery={every(a.contestTrend.length)}
                  data={a.contestTrend.map((c) => ({ key: c.id, label: dm(c.date), value: c.liveAttendancePct, title: c.title }))}
                />
                <TableView caption="Live attendance per contest" head={["Contest", "Live"]} rows={[...a.contestTrend].reverse().map((c) => [`${dm(c.date)} · ${c.title}`, `${c.liveAttendancePct}%`])} />
              </>
            )}
          </div>
        </Panel>
        <Panel title="Average solved live per contest" description="Among students who attended live">
          <div className="p-4">
            {a.contestTrend.length === 0 ? (
              <EmptyState title="No synced contests in this range" />
            ) : (
              <>
                <ColumnChart
                  ariaLabel="Average problems solved live per contest"
                  valueLabel="solved on average"
                  labelEvery={every(a.contestTrend.length)}
                  data={a.contestTrend.map((c) => ({ key: c.id, label: dm(c.date), value: c.avgSolvedLive, title: `${c.title} · ${c.problemCount} problems` }))}
                />
                <TableView caption="Average solved live" head={["Contest", "Avg solved / problems"]} rows={[...a.contestTrend].reverse().map((c) => [`${dm(c.date)} · ${c.title}`, `${c.avgSolvedLive} / ${c.problemCount}`])} />
              </>
            )}
          </div>
        </Panel>
        <Panel title="Upsolve rate per contest" description="Problems left after the contest that were solved later">
          <div className="p-4">
            {a.contestTrend.length === 0 ? (
              <EmptyState title="No synced contests in this range" />
            ) : (
              <>
                <ColumnChart
                  ariaLabel="Upsolve rate per contest"
                  valueLabel="upsolved"
                  max={100}
                  suffix="%"
                  labelEvery={every(a.contestTrend.length)}
                  data={a.contestTrend.map((c) => ({ key: c.id, label: dm(c.date), value: c.upsolveRatePct, title: c.title }))}
                />
                <TableView caption="Upsolve rate" head={["Contest", "Upsolve rate"]} rows={[...a.contestTrend].reverse().map((c) => [`${dm(c.date)} · ${c.title}`, `${c.upsolveRatePct}%`])} />
              </>
            )}
          </div>
        </Panel>
        <Panel title="Class attendance per day" description={`Share of the batch marked Present · ${rangeText}`}>
          <div className="p-4">
            {a.classTrend.length === 0 ? (
              <EmptyState title="No attendance taken in this range">
                Mark attendance on the <Link href="/attendance" className="text-primary hover:underline">Attendance</Link> page.
              </EmptyState>
            ) : (
              <>
                <ColumnChart
                  ariaLabel="Class attendance per day"
                  valueLabel="present"
                  max={100}
                  suffix="%"
                  labelEvery={every(a.classTrend.length)}
                  data={a.classTrend.map((d) => ({ key: d.date, label: dm(d.date), value: d.presentPct, title: `${dm(d.date)} · ${d.present} of ${a.students} present` }))}
                />
                <TableView caption="Class attendance per day" head={["Day", "Present"]} rows={[...a.classTrend].reverse().map((d) => [dm(d.date), `${d.present} (${d.presentPct}%)`])} />
              </>
            )}
          </div>
        </Panel>
      </div>

      {/* Practice + homework + ratings */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Practice solves per week" description="New problems outside group contests · last 12 weeks">
          <div className="p-4">
            <ColumnChart
              ariaLabel="Practice problems solved per week by the batch"
              valueLabel="problems"
              labelEvery={2}
              data={a.practiceWeeks.map((w) => ({ key: w.week, label: dm(w.week), value: w.solved, title: `Week of ${dm(w.week)} · ${w.students} student${w.students === 1 ? "" : "s"}` }))}
            />
            <TableView caption="Practice per week" head={["Week of", "Solved (students)"]} rows={[...a.practiceWeeks].reverse().map((w) => [dm(w.week), `${w.solved} (${w.students})`])} />
          </div>
        </Panel>
        <Panel title="Homework completion by sheet" description="Problems solved ÷ problems assigned, whole batch">
          <div className="p-4">
            {a.homework.length === 0 ? (
              <EmptyState title="No homework imported">
                Import the master sheet on the <Link href="/homework" className="text-primary hover:underline">Homework</Link> page.
              </EmptyState>
            ) : (
              <BarList valueLabel="% complete" data={a.homework.map((h) => ({ label: h.title, value: h.completionPct }))} />
            )}
          </div>
        </Panel>
        <Panel title="Rating distribution" description="Current Codeforces rating">
          <div className="p-4">
            <ColumnChart
              ariaLabel="Students by rating band"
              valueLabel="students"
              data={a.ratingDistribution.map((r) => ({ key: r.label, label: r.label.replace("–", "-").replace("Unrated", "None"), value: r.students, title: r.label }))}
            />
            <TableView caption="Rating distribution" head={["Rating", "Students"]} rows={a.ratingDistribution.map((r) => [r.label, r.students])} />
          </div>
        </Panel>
      </div>

      {/* Colleges */}
      <Panel title="By college" description="Averages per student; class and contest attendance use the selected range">
        <div className={tableScroll} style={{ maxHeight: 420 }}>
          <table className="w-full min-w-[720px] text-sm">
            <thead className={stickyHead}>
              <tr>
                <th className={th}>College</th>
                <th className={cn(th, "text-right")}>Students</th>
                <th className={cn(th, "text-right")}>Class attendance</th>
                <th className={cn(th, "text-right")}>Contest attendance</th>
                <th className={cn(th, "text-right")}>Homework</th>
                <th className={cn(th, "text-right")}>Avg rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {a.colleges.map((c) => (
                <tr key={c.college} className="hover:bg-muted/30">
                  <td className={td}>{c.college}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{c.students}</td>
                  <td className={cn(td, "text-right tabular-nums", c.classPct != null && c.classPct < 75 && "text-amber-700 dark:text-amber-300")}>{p(c.classPct)}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{p(c.contestPct)}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{p(c.hwPct)}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{c.rating ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Highlights */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Most improved rating" description="Change over the last 30 days">
          {a.improvers.length === 0 ? (
            <EmptyState title="No rating gains in the last 30 days" />
          ) : (
            <ol className="divide-y divide-border">
              {a.improvers.map((s, i) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                  <span className="w-4 text-right tabular-nums text-muted-foreground">{i + 1}</span>
                  <Link href={`/students/${encodeURIComponent(s.niatId)}`} className="min-w-0 flex-1 truncate hover:text-primary">
                    {s.name ?? s.cfHandle}
                  </Link>
                  <span className="tabular-nums text-muted-foreground">{s.rating}</span>
                  <span className="w-14 text-right tabular-nums text-emerald-700 dark:text-emerald-300">▲ +{s.ratingChange}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title="Lowest class attendance" description={`Follow up first · ${rangeText}`}>
          {a.lowestAttendance.length === 0 ? (
            <EmptyState title="No attendance taken in this range" />
          ) : (
            <ol className="divide-y divide-border">
              {a.lowestAttendance.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                  <Link href={`/students/${encodeURIComponent(s.niatId)}`} className="min-w-0 flex-1 truncate hover:text-primary">
                    {s.name ?? s.cfHandle}
                  </Link>
                  <span className="text-xs text-muted-foreground">contests {p(s.contestPct)}</span>
                  <span className={cn("w-12 text-right tabular-nums", (s.classPct ?? 0) < 75 && "text-amber-700 dark:text-amber-300")}>{p(s.classPct)}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}
