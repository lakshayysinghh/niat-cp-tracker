"use client";

import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import { dayLabel, effectiveMark, effectiveNote, markAll, NOTE_MAX, rowChanges, savedCounts, setMark, setNote, shiftDate, type Mark } from "@/lib/attendance";
import { cn } from "@/lib/utils";

type Filter = "ALL" | "PRESENT" | "ABSENT" | "NOT_MARKED";

interface StudentRow {
  id: string;
  niatId: string;
  name: string | null;
  college: string | null;
  cfHandle: string;
}

export function AttendanceSheet({
  batches,
  batchId,
  date,
  today,
  students,
  saved,
  notes = {},
}: {
  batches: Array<{ id: string; name: string; students: number }>;
  batchId: string;
  date: string;
  today: string;
  students: StudentRow[];
  saved: Record<string, Mark>;
  notes?: Record<string, string>;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Record<string, Mark>>({});
  const [pendingNotes, setPendingNotes] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [focus, setFocus] = useState(0);
  const [saving, setSaving] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const rowRefs = useRef<Array<HTMLLIElement | null>>([]);

  const batchName = batches.find((b) => b.id === batchId)?.name ?? "Batch";
  const changes = useMemo(() => rowChanges(saved, pending, notes, pendingNotes), [saved, pending, notes, pendingNotes]);
  const changedIds = useMemo(() => new Set(changes.map((c) => c.studentId)), [changes]);
  const dirty = changes.length > 0;
  const counts = useMemo(() => savedCounts(students.map((s) => s.id), saved), [students, saved]);

  // Filters use the SAVED mark, so a student you change stays listed until you save.
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return students.filter((s) => {
      const m = saved[s.id] ?? null;
      if (filter === "PRESENT" && m !== "PRESENT") return false;
      if (filter === "ABSENT" && m !== "ABSENT") return false;
      if (filter === "NOT_MARKED" && m !== null) return false;
      return !needle || (s.name ?? "").toLowerCase().includes(needle) || s.niatId.toLowerCase().includes(needle) || s.cfHandle.toLowerCase().includes(needle);
    });
  }, [students, saved, filter, q]);

  const focusIndex = Math.min(focus, Math.max(0, visible.length - 1));

  const go = useCallback(
    (nextBatch: string, nextDate: string) => {
      const url = `/attendance?batch=${nextBatch}&date=${nextDate}`;
      if (dirty) setLeaveTo(url);
      else router.push(url);
    },
    [dirty, router],
  );

  const save = useCallback(async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const r = await api<{ saved: number }>("/api/attendance", "PUT", { date, marks: changes });
    setSaving(false);
    if (!r.ok) {
      toast.error("Could not save attendance", { description: r.error ?? undefined });
      return;
    }
    toast.success(`Saved ${r.data?.saved ?? changes.length} mark${changes.length === 1 ? "" : "s"} for ${dayLabel(date, today)}`);
    setPending({});
    setPendingNotes({});
    router.refresh();
  }, [dirty, saving, date, changes, today, router]);

  // Warn before closing the tab with unsaved marks.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // Keyboard: ↑ ↓ or J K move · P / A mark · Ctrl/Cmd+S save. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey || leaveTo) return;
      const k = e.key.toLowerCase();
      if (k === "arrowdown" || k === "j") {
        e.preventDefault();
        setFocus((i) => Math.min(Math.min(i, visible.length - 1) + 1, visible.length - 1));
      } else if (k === "arrowup" || k === "k") {
        e.preventDefault();
        setFocus((i) => Math.max(Math.min(i, visible.length - 1) - 1, 0));
      } else if ((k === "p" || k === "a") && visible[focusIndex]) {
        e.preventDefault();
        const id = visible[focusIndex].id;
        setPending((p) => setMark(id, k === "p" ? "PRESENT" : "ABSENT", saved, p));
        setFocus((i) => Math.min(i + 1, visible.length - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, focusIndex, saved, save, leaveTo]);

  useEffect(() => {
    rowRefs.current[focusIndex]?.scrollIntoView({ block: "nearest" });
  }, [focusIndex]);

  const FILTERS: Array<[Filter, string, number]> = [
    ["ALL", "All", counts.all],
    ["PRESENT", "Present", counts.present],
    ["ABSENT", "Absent", counts.absent],
    ["NOT_MARKED", "Not marked", counts.notMarked],
  ];

  return (
    <div className="flex flex-col gap-4 pb-20">
      {/* Batch tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Batch">
        {batches.map((b) => (
          <button
            key={b.id}
            type="button"
            role="tab"
            aria-selected={b.id === batchId}
            onClick={() => b.id !== batchId && go(b.id, date)}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors",
              b.id === batchId ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card/40 hover:bg-muted",
            )}
          >
            {b.name}
            <span className={cn("text-xs tabular-nums", b.id === batchId ? "opacity-80" : "text-muted-foreground")}>{b.students}</span>
          </button>
        ))}
      </div>

      {/* Date + bulk actions */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm font-medium">Date</span>
        <Button variant="outline" size="icon" onClick={() => go(batchId, shiftDate(date, -1))} aria-label="Previous day">
          <ChevronLeft className="size-4" />
        </Button>
        <Input
          type="date"
          value={date}
          max={today}
          onChange={(e) => e.target.value && e.target.value <= today && go(batchId, e.target.value)}
          aria-label="Attendance date"
          className="h-9 w-40"
        />
        <Button variant="outline" size="icon" onClick={() => go(batchId, shiftDate(date, 1))} disabled={date >= today} aria-label="Next day">
          <ChevronRight className="size-4" />
        </Button>
        <span className="text-sm text-muted-foreground">{dayLabel(date, today)}</span>
        <div className="flex gap-2 sm:ml-4">
          <Button variant="outline" size="sm" onClick={() => setPending((p) => markAll(visible.map((s) => s.id), "PRESENT", saved, p))} disabled={!visible.length}>
            Mark all present
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPending((p) => markAll(visible.map((s) => s.id), "ABSENT", saved, p))} disabled={!visible.length}>
            Mark all absent
          </Button>
        </div>
      </div>

      {/* Search + filter tabs */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${batchName} by name, NIAT ID or handle`} aria-label="Search students" className="h-10 pl-9" />
        </div>
        <div className="inline-flex rounded-lg border border-border bg-card/40 p-1" role="tablist" aria-label="Filter">
          {FILTERS.map(([key, label, n]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm", filter === key ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
              <span className={cn("rounded px-1.5 text-[11px] tabular-nums", filter === key ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground")}>{n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{batchName}</span> · {students.length} students · Not marked counts as Absent.
        <br />
        Filters use the saved mark, so a student you change stays listed until you save. Names open in a new tab. Keys: ↑ ↓ or J K move · P / A mark · Ctrl+S save.
      </div>

      {/* Rows */}
      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          {students.length === 0 ? `No students in ${batchName} yet. Import them from the Students page.` : "No students match this search or filter."}
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-card/40">
          {visible.map((s, i) => {
            const mark = effectiveMark(s.id, saved, pending);
            const unsaved = changedIds.has(s.id);
            const note = effectiveNote(s.id, notes, pendingNotes);
            return (
              <li
                key={s.id}
                ref={(el) => {
                  rowRefs.current[i] = el;
                }}
                onClick={() => setFocus(i)}
                className={cn(
                  "flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 sm:flex-nowrap",
                  unsaved && "bg-amber-500/[0.06]",
                  i === focusIndex && "relative z-10 ring-1 ring-inset ring-primary/50",
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <a href={`/students/${encodeURIComponent(s.niatId)}`} target="_blank" rel="noreferrer" className="truncate font-medium hover:text-primary">
                      {s.name ?? s.cfHandle}
                    </a>
                    {unsaved && <span className="shrink-0 rounded-full border border-amber-400/40 px-2 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300">Unsaved</span>}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">{[s.niatId, s.college].filter(Boolean).join(" · ")}</div>
                </div>
                <Input
                  value={note}
                  onChange={(e) => setPendingNotes((p) => setNote(s.id, e.target.value, notes, p))}
                  onFocus={() => setFocus(i)}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
                  }}
                  maxLength={NOTE_MAX}
                  placeholder={mark === "PRESENT" ? "Remark (optional)" : "Reason / remark"}
                  aria-label={`Remark for ${s.name ?? s.niatId}`}
                  title={note || undefined}
                  className={cn("order-last h-8 w-full text-xs sm:order-none sm:w-56 sm:shrink-0 lg:w-72", note && "border-primary/40")}
                />
                <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-border" role="group" aria-label={`Attendance for ${s.name ?? s.niatId}`}>
                  <button
                    type="button"
                    aria-pressed={mark === "PRESENT"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocus(i);
                      setPending((p) => setMark(s.id, "PRESENT", saved, p));
                    }}
                    className={cn("px-4 py-2 text-sm font-medium transition-colors", mark === "PRESENT" ? "bg-emerald-600 text-white" : "hover:bg-muted")}
                  >
                    Present
                  </button>
                  <button
                    type="button"
                    aria-pressed={mark === "ABSENT"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocus(i);
                      setPending((p) => setMark(s.id, "ABSENT", saved, p));
                    }}
                    className={cn("border-l border-border px-4 py-2 text-sm font-medium transition-colors", mark === "ABSENT" ? "bg-red-600 text-white" : "hover:bg-muted")}
                  >
                    Absent
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Sticky save bar */}
      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur md:left-60">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-3 px-4 py-3 sm:px-8">
            <span className="text-sm">
              <span className="font-medium text-amber-700 dark:text-amber-300">
                {changes.length} unsaved change{changes.length === 1 ? "" : "s"}
              </span>{" "}
              <span className="text-muted-foreground">· {dayLabel(date, today)} · {batchName}</span>
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => {
                  setPending({});
                  setPendingNotes({});
                }}
                disabled={saving}
              >
                Discard
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </div>
          </div>
        </div>
      )}

      <Dialog open={leaveTo !== null} onOpenChange={(v) => !v && setLeaveTo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard {changes.length} unsaved change{changes.length === 1 ? "" : "s"}?</DialogTitle>
            <DialogDescription>You marked students for {dayLabel(date, today)} without saving. Save them first, or discard and continue.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                const to = leaveTo;
                setLeaveTo(null);
                setPending({});
                setPendingNotes({});
                if (to) router.push(to);
              }}
            >
              Discard and continue
            </Button>
            <Button
              onClick={async () => {
                const to = leaveTo;
                setLeaveTo(null);
                await save();
                if (to) router.push(to);
              }}
            >
              Save and continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
