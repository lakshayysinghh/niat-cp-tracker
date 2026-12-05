"use client";

import { FileUp, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api-client";

interface Preview {
  batchName: string;
  dates: Array<{ date: string; present: number; absent: number; notes: number }>;
  matched: Array<{ row: number; niatId: string; name: string | null; by: string }>;
  unmatched: Array<{ row: number; name: string | null; phone: string | null; reason: string }>;
  rowWarnings: Array<{ row: number; name: string | null; warning: string }>;
  warnings: string[];
  marks: { new: number; changed: number; same: number };
  notes: number;
}
interface Result {
  students: number;
  days: number;
  marks: number;
  notes: number;
  unmatched: number;
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Import the team's attendance Google Sheet (CSV) into one batch. */
export function ImportAttendanceButton({ batchId, batchName, disabled }: { batchId: string; batchName: string; disabled?: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState<null | "preview" | "commit">(null);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setCsv("");
    setFileName(null);
    setPreview(null);
    setResult(null);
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
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Import attendance into {batchName}</DialogTitle>
            <DialogDescription>
              In Google Sheets: File → Download → Comma-separated values. Columns: No, Name, College Name, <span className="text-foreground">Mobile No.</span>, then one column
              per date (<span className="text-foreground">03/08/2026</span>…) with Present / Absent, and a <span className="text-foreground">Reasons</span> column after any
              date. Students are matched by mobile number. Blank cells never erase marks already saved.
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {(
                [
                  ["Students", result.students],
                  ["Days", result.days],
                  ["Marks saved", result.marks],
                  ["Reasons saved", result.notes],
                ] as const
              ).map(([l, v]) => (
                <div key={l} className="rounded-lg border border-border p-3">
                  <div className="text-xs text-muted-foreground">{l}</div>
                  <div className="text-lg font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
          ) : preview ? (
            <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1 text-sm">
              <p>
                <span className="font-medium">{preview.matched.length}</span> students matched · <span className="font-medium">{preview.dates.length}</span> days ·{" "}
                <span className="font-medium">{total}</span> marks (<span className="text-emerald-700 dark:text-emerald-300">{preview.marks.new} new</span>,{" "}
                <span className="text-amber-700 dark:text-amber-300">{preview.marks.changed} changed</span>, {preview.marks.same} same) ·{" "}
                <span className="font-medium">{preview.notes}</span> reasons
                {preview.unmatched.length > 0 && <span className="text-amber-700 dark:text-amber-300"> · {preview.unmatched.length} rows not matched</span>}
              </p>
              <div className="scrollbar-thin max-h-48 overflow-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-popover text-muted-foreground">
                    <tr>
                      {["Day", "Present", "Absent", "Reasons"].map((h) => (
                        <th key={h} className={h === "Day" ? "px-2 py-1.5 text-left font-medium" : "px-2 py-1.5 text-right font-medium"}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {preview.dates.map((d) => (
                      <tr key={d.date}>
                        <td className="px-2 py-1">{dmy(d.date)}/{d.date.slice(0, 4)}</td>
                        <td className="px-2 py-1 text-right">{d.present}</td>
                        <td className="px-2 py-1 text-right">{d.absent}</td>
                        <td className="px-2 py-1 text-right">{d.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.warnings.length > 0 && (
                <ul className="list-inside list-disc text-xs text-amber-700 dark:text-amber-200">
                  {preview.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              {preview.unmatched.length > 0 && (
                <div className="rounded-lg border border-amber-400/25 bg-amber-500/5 p-3">
                  <p className="mb-1.5 text-xs font-medium text-amber-700 dark:text-amber-200">Rows not matched (skipped)</p>
                  <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-100/90">
                    {preview.unmatched.map((u) => (
                      <li key={u.row}>
                        Row {u.row}
                        {u.name ? ` · ${u.name}` : ""}
                        {u.phone ? ` · ${u.phone}` : ""}: {u.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {preview.rowWarnings.length > 0 && (
                <div className="rounded-lg border border-border p-3">
                  <p className="mb-1.5 text-xs font-medium">Cells skipped</p>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {preview.rowWarnings.map((w, i) => (
                      <li key={i}>
                        Row {w.row}
                        {w.name ? ` · ${w.name}` : ""}: {w.warning}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 2_000_000) return setError("File is larger than 2 MB");
                    setCsv(await f.text());
                    setFileName(f.name);
                    setError(null);
                  }}
                />
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <FileUp className="size-4" aria-hidden />
                  Choose CSV
                </Button>
                <span className="text-xs text-muted-foreground">{fileName ?? "or paste the sheet below"}</span>
              </div>
              <textarea
                value={csv}
                onChange={(e) => {
                  setCsv(e.target.value);
                  setFileName(null);
                }}
                placeholder={"No,Name,College Name,Mobile No.,03/08/2026,05/08/2026,Reasons\n1,…"}
                wrap="off"
                spellCheck={false}
                className="block h-48 w-full min-w-0 resize-none overflow-auto rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              />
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
                  Back
                </Button>
                <Button onClick={() => run(false)} disabled={pending !== null || preview.matched.length === 0}>
                  {pending === "commit" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Import {total} marks
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={() => run(true)} disabled={pending !== null || !csv.trim()}>
                  {pending === "preview" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Preview
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
