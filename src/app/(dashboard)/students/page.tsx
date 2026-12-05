import { AddStudentButton, ImportStudentsButton, SampleCsvButton, VerifyHandlesButton } from "@/components/student-dialogs";
import { StudentsTable } from "@/components/students-table";
import { PageHeader } from "@/components/ui-kit";
import { verifySession } from "@/lib/auth";
import { listBatches } from "@/lib/batches";
import { listRoster } from "@/lib/queries/students";

export const metadata = { title: "Students" };

export default async function StudentsPage() {
  await verifySession();
  const [{ rows }, batchList] = await Promise.all([listRoster(), listBatches()]);
  const batches = batchList.map((b) => ({ id: b.id, name: b.name }));
  const issues = rows.filter((r) => r.handleStatus !== "VALID").length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Students"
        description={
          <>
            {batches.length > 1 ? `${rows.length} students in ${batches.length} batches` : `${rows.length} in ${batches[0]?.name ?? "Batch 1"}`}
            {issues > 0 && <span className="text-amber-700 dark:text-amber-300"> · {issues} handle issue{issues === 1 ? "" : "s"}</span>}
          </>
        }
        actions={
          <>
            <SampleCsvButton />
            <VerifyHandlesButton />
            <ImportStudentsButton batches={batches} />
            <AddStudentButton batches={batches} />
          </>
        }
      />
      <StudentsTable rows={rows} batches={batches} />
    </div>
  );
}
