"use client";

import { ArrowLeft, Download, FileUp, Loader2, Search, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type Mark = "PRESENT" | "ABSENT";
interface Cell {
  status: Mark | null;
  note: string | null;
  change: "new" | "changed" | "same" | null;
  was: Mark | null;
}
interface Row {
  row: number;
  name: string | null;
  niatId: string | null;
  matched: boolean;
  days: Record<string, Cell>;
}
interface Preview {
  batchName: string;
  dates: Array<{ date: string; present: number; absent: number; notes: number }>;
  matched: Array<{ row: number }>;
  unmatched: Array<{ row: number; name: string | null; phone: string | null; reason: string }>;
  rowWarnings: Array<{ row: number; name: string | null; warning: string }>;
  warnings: string[];
  marks: { new: number; changed: number; same: number };
  notes: number;
  rows: Row[];
}
interface Result {
  students: number;
  days: number;
  marks: number;
  notes: number;
}
type Filter = "all" | "changes" | "unmatched";

const MAX_FILE = 2_000_000;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SAMPLE = [
  "No,Name,College Name,Mobile No.,03/08/2026,05/08/2026,Reasons,23-Sep-2026,Reasons",
  "1,Sample Student One,Sample University,9000000001,Present,Absent,Fever,Present,",
  "2,Sample Student Two,Sample University,9000000002,Absent,Present,,Absent,College exams",
].join("\n");

function downloadSample() {
  const url = URL.createObjectURL(new Blob([SAMPLE + "\n"], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "attendance-sample.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** Import the team's attendance Google Sheet (CSV): check the file, review the grid, then save. */
export function ImportAttendanceButton({ batchId, batchName, disabled }: { batchId: string; batchName: string; disabled?: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState<null | "preview" | "commit">(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  function reset() {
    setCsv("");
    setFileName(null);
    setPasteMode(false);
    setPreview(null);
    setResult(null);
    setError(null);
    setFilter("all");
    setQuery("");
  }

  async function takeFile(f: File | undefined) {
    if (!f) return;
    if (!/\.csv$/i.test(f.name) && f.type !== "text/csv") return setError("Choose a .csv file (Google Sheets: File → Download → Comma-separated values)");
    if (f.size > MAX_FILE) return setError("File is larger than 2 MB");
    setCsv(await f.text());
    setFileName(f.name);
    setError(null);
  }

  async function run(dryRun: boolean) {
    setPending(dryRun ? "preview" : "commit");
    setError(null);
    const r = await api<{ preview: Preview; result?: Result }>("/api/attendance/import", "POST", { csv, batchId, dryRun });
    setPending(null);
    if (!r.ok || !r.data) return setError(r.error);
    if (dryRun) setPreview(r.data.preview);
    else {
      setResult(r.data.result ?? null);
      router.refresh();
    }
  }

  const total = preview ? preview.marks.new + preview.marks.changed + preview.marks.same : 0;
  const toWrite = preview ? preview.marks.new + preview.marks.changed : 0;

  const rows = useMemo(() => {
    if (!preview) return [];
    const q = query.trim().toLowerCase();
    return preview.rows.filter((r) => {
      if (filter === "unmatched" && r.matched) return false;
      if (filter === "changes" && !(r.matched && Object.values(r.days).some((c) => c.change === "new" || c.change === "changed"))) return false;
      return !q || (r.name ?? "").toLowerCase().includes(q) || (r.niatId ?? "").toLowerCase().includes(q);
    });
  }, [preview, filter, query]);

  const warnByRow = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const w of preview?.rowWarnings ?? []) m.set(w.row, [...(m.get(w.row) ?? []), w.warning]);
    for (const u of preview?.unmatched ?? []) m.set(u.row, [u.reason, ...(m.get(u.row) ?? [])]);
    return m;
  }, [preview]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        <Upload className="size-4" aria-hidden />
        Import sheet
      </Button>
      <Dialog open={open} onOpenChange={(o) => pending === null && setOpen(o)}>
        <DialogContent className={cn("grid-cols-[minmax(0,1fr)]", preview && !result ? "sm:max-w-[min(80rem,calc(100%-2rem))]" : "sm:max-w-3xl")}>
          <DialogHeader>
            <DialogTitle>
              {result ? "Attendance saved" : preview ? `Review before saving · ${batchName}` : `Import attendance · ${batchName}`}
            </DialogTitle>
            <DialogDescription>
              {result
                ? `The sheet has been saved to ${batchName}.`
                : preview
                  ? "This is exactly what will be saved. Nothing is written until you press Save."
                  : "Upload the batch's attendance sheet. You'll see every student and day before anything is saved."}
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ["Students", result.students],
                  ["Days", result.days],
                  ["Marks in sheet", result.marks],
                  ["Reasons", result.notes],
                ] as const
              ).map(([l, v]) => (
                <Stat key={l} label={l} value={v} />
              ))}
            </div>
          ) : preview ? (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                <Stat label="Students matched" value={preview.matched.length} />
                <Stat label="Days" value={preview.dates.length} />
                <Stat label="New marks" value={preview.marks.new} tone="good" />
                <Stat label="Changed" value={preview.marks.changed} tone={preview.marks.changed ? "warn" : undefined} />
                <Stat label="Already saved" value={preview.marks.same} />
                <Stat label="Not matched" value={preview.unmatched.length} tone={preview.unmatched.length ? "bad" : undefined} />
              </div>

              {preview.warnings.length > 0 && (
                <ul className="list-inside list-disc rounded-lg border border-amber-400/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  {preview.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg bg-muted p-0.5 text-xs">
                  {(
                    [
                      ["all", `All rows (${preview.rows.length})`],
                      ["changes", "New & changed"],
                      ["unmatched", `Not matched (${preview.unmatched.length})`],
                    ] as const
                  ).map(([k, l]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFilter(k)}
                      className={cn("rounded-md px-2.5 py-1 font-medium transition-colors", filter === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                <label className="relative ml-auto">
                  <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search name or NIAT ID"
                    className="h-8 w-56 rounded-md border border-input bg-transparent pr-2 pl-7 text-xs outline-none focus-visible:border-ring"
                  />
                </label>
              </div>

              <div className="scrollbar-thin max-h-[52vh] overflow-auto rounded-lg border border-border">
                <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      <th className="sticky top-0 left-0 z-30 min-w-56 border-b border-border bg-popover px-3 py-2 text-left font-medium text-muted-foreground">Student</th>
                      {preview.dates.map((d) => (
                        <th
                          key={d.date}
                          title={`${d.present} present · ${d.absent} absent${d.notes ? ` · ${d.notes} reasons` : ""}`}
                          className="sticky top-0 z-20 border-b border-border bg-popover px-1 py-2 text-center font-medium whitespace-nowrap text-muted-foreground tabular-nums"
                        >
                          {ddmm(d.date)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const warn = warnByRow.get(r.row);
                      return (
                        <tr key={r.row} className={cn("group", !r.matched && "text-muted-foreground")}>
                          <td className="sticky left-0 z-10 border-b border-border bg-popover px-3 py-1.5 group-hover:bg-muted">
                            <div className="flex items-center gap-2">
                              <span className="w-7 shrink-0 text-[10px] text-muted-foreground tabular-nums">#{r.row}</span>
                              <div className="min-w-0">
                                <div className={cn("max-w-52 truncate font-medium", r.matched && "text-foreground")}>{r.name ?? "(no name)"}</div>
                                <div className="text-[10px] text-muted-foreground">
                                  {r.matched ? (
                                    r.niatId
                                  ) : (
                                    <span className="font-medium text-red-600 dark:text-red-300" title={warn?.[0]}>
                                      Not matched · skipped
                                    </span>
                                  )}
                                  {r.matched && warn && (
                                    <span className="ml-1.5 text-amber-700 dark:text-amber-300" title={warn.join("\n")}>
                                      · {warn.length} cell{warn.length > 1 ? "s" : ""} skipped
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          {preview.dates.map((d) => (
                            <td key={d.date} className="border-b border-border px-1 py-1.5 text-center group-hover:bg-muted/60">
                              <MarkCell cell={r.days[d.date]} matched={r.matched} />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={preview.dates.length + 1} className="px-3 py-8 text-center text-muted-foreground">
                          No rows match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Pill status="PRESENT" /> Present
                </span>
                <span className="flex items-center gap-1.5">
                  <Pill status="ABSENT" /> Absent
                </span>
                <span className="flex items-center gap-1.5">
                  <Pill status="PRESENT" changed /> Changes a saved mark
                </span>
                <span className="flex items-center gap-1.5">
                  <Pill status="ABSENT" note /> Has a reason (hover to read)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="text-muted-foreground/60">·</span> Blank: left as it is
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex justify-end">
                <Button variant="outline" size="sm" onClick={downloadSample}>
                  <Download className="size-4" aria-hidden />
                  Download sample CSV
                </Button>
              </div>
              <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 rounded-lg bg-muted/60 px-4 py-3 text-sm">
                <dt className="text-muted-foreground">Columns</dt>
                <dd>
                  <Code>No</Code>, <Code>Name</Code>, <Code>College Name</Code>, <Code>Mobile No.</Code>, then one column per date. A <Code>Reasons</Code> column belongs
                  to the date before it.
                </dd>
                <dt className="text-muted-foreground">Date headers</dt>
                <dd>
                  <Code>03/08/2026</Code> or <Code>23-Sep-2026</Code>
                </dd>
                <dt className="text-muted-foreground">Values</dt>
                <dd>
                  <Code>Present</Code>, <Code>Absent</Code>, <Code>P</Code>, <Code>A</Code>; blank, <Code>NA</Code> or <Code>-</Code> changes nothing.
                </dd>
                <dt className="text-muted-foreground">Rules</dt>
                <dd>Students are matched by mobile number. Blank cells never erase saved marks or reasons. Same date twice = Present if present in either.</dd>
              </dl>

              {pasteMode ? (
                <textarea
                  value={csv}
                  onChange={(e) => {
                    setCsv(e.target.value);
                    setFileName(null);
                  }}
                  wrap="off"
                  spellCheck={false}
                  autoFocus
                  placeholder={"No,Name,College Name,Mobile No.,03/08/2026,05/08/2026,Reasons\n1,…"}
                  className="block h-44 w-full min-w-0 resize-none overflow-auto rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    void takeFile(e.dataTransfer.files[0]);
                  }}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg border border-dashed px-4 py-4 text-left transition-colors",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{fileName ?? "Choose or drop a .csv file"}</span>
                    <span className="block text-xs text-muted-foreground">
                      {fileName ? `${csv.split("\n").length} lines · click to choose another file` : "Max 2 MB. Nothing is saved until you confirm."}
                    </span>
                  </span>
                </button>
              )}
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void takeFile(e.target.files?.[0])} />
              <button type="button" onClick={() => setPasteMode((p) => !p)} className="self-start text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                {pasteMode ? "Upload a file instead" : "or paste the sheet instead"}
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-300">
              {error}
            </p>
          )}
          <DialogFooter>
            {result ? (
              <Button onClick={() => setOpen(false)}>Done</Button>
            ) : preview ? (
              <>
                <Button variant="outline" onClick={() => setPreview(null)} disabled={pending !== null}>
                  <ArrowLeft className="size-4" aria-hidden />
                  Back
                </Button>
                <Button onClick={() => run(false)} disabled={pending !== null || preview.matched.length === 0 || (toWrite === 0 && preview.notes === 0)}>
                  {pending === "commit" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {toWrite === 0 && preview.notes === 0
                    ? "Nothing new to save"
                    : `Save attendance (${toWrite} new/changed of ${total} marks)`}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={() => run(true)} disabled={pending !== null || !csv.trim()}>
                  {pending === "preview" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Check file
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded border border-border bg-background px-1 py-0.5 font-mono text-[11px]">{children}</code>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div
        className={cn(
          "text-lg font-semibold tabular-nums",
          tone === "good" && "text-emerald-700 dark:text-emerald-300",
          tone === "warn" && "text-amber-700 dark:text-amber-300",
          tone === "bad" && "text-red-600 dark:text-red-300",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function Pill({ status, changed, note, faded }: { status: Mark; changed?: boolean; note?: boolean; faded?: boolean }) {
  return (
    <span
      className={cn(
        "relative inline-flex size-6 items-center justify-center rounded-md text-[11px] font-semibold",
        status === "PRESENT" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-red-500/15 text-red-700 dark:text-red-300",
        changed && "ring-2 ring-amber-500",
        faded && "opacity-40",
      )}
    >
      {status === "PRESENT" ? "P" : "A"}
      {note && <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-sky-500" />}
    </span>
  );
}

function MarkCell({ cell, matched }: { cell: Cell | undefined; matched: boolean }) {
  if (!cell) return <span className="text-muted-foreground/50">·</span>;
  const title = [
    cell.status === "PRESENT" ? "Present" : cell.status === "ABSENT" ? "Absent" : "No mark (reason only)",
    cell.change === "changed" && cell.was ? `was ${cell.was === "PRESENT" ? "Present" : "Absent"} in the dashboard` : null,
    cell.change === "same" ? "already saved" : null,
    cell.note ? `Reason: ${cell.note}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!cell.status) {
    return (
      <span title={title} className="inline-flex size-6 items-center justify-center text-sky-600 dark:text-sky-300">
        ✎
      </span>
    );
  }
  return (
    <span title={title}>
      <Pill status={cell.status} changed={cell.change === "changed"} note={!!cell.note} faded={!matched} />
    </span>
  );
}
