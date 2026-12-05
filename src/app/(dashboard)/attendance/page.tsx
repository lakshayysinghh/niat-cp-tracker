import { ImportAttendanceButton } from "@/components/attendance-import";
import { AttendanceSheet } from "@/components/attendance-sheet";
import { PageHeader } from "@/components/ui-kit";
import { resolveDate, todayIst } from "@/lib/attendance";
import { verifySession } from "@/lib/auth";
import { listBatches } from "@/lib/batches";
import { getAttendanceDay } from "@/lib/queries/attendance";

export const metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: PageProps<"/attendance">) {
  await verifySession();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  const today = todayIst();
  const date = resolveDate(one(sp.date), today);
  const batches = await listBatches();
  const requested = one(sp.batch);
  const batch = batches.find((b) => b.id === requested) ?? batches[0];
  const day = batch ? await getAttendanceDay(batch.id, date) : { students: [], saved: {}, notes: {} };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Mark attendance"
        description="Pick a batch and a day, then mark each student Present or Absent and add a reason where needed. Not marked counts as Absent."
        actions={batch ? <ImportAttendanceButton batchId={batch.id} batchName={batch.name} disabled={batch.students === 0} /> : undefined}
      />
      {batch ? (
        // Keyed by batch + date so unsaved marks never leak between days or batches.
        <AttendanceSheet key={`${batch.id}-${date}`} batches={batches} batchId={batch.id} date={date} today={today} students={day.students} saved={day.saved} notes={day.notes} />
      ) : (
        <p className="text-sm text-muted-foreground">No batches yet. Create one in Settings.</p>
      )}
    </div>
  );
}
