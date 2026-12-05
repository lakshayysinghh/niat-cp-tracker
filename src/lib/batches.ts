import "server-only";
import { asc, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { batches, students } from "@/db/schema";
import { getDefaultBatchId } from "@/lib/sync/runs";

/** Batches with student counts, oldest first ("Batch 1", "Batch 2", …). */
export async function listBatches() {
  const [rows, counts] = await Promise.all([
    db.select({ id: batches.id, name: batches.name, createdAt: batches.createdAt }).from(batches).orderBy(asc(batches.createdAt)),
    db.select({ batchId: students.batchId, n: count() }).from(students).groupBy(students.batchId),
  ]);
  const by = new Map(counts.map((c) => [c.batchId, c.n]));
  return rows.map((b) => ({ id: b.id, name: b.name, students: by.get(b.id) ?? 0 }));
}

export type BatchSummary = Awaited<ReturnType<typeof listBatches>>[number];

/** A valid batch id from the request, or the default (oldest) batch. Null only for an unknown id. */
export async function resolveBatchId(requested: string | null | undefined): Promise<string | null> {
  if (!requested) return getDefaultBatchId();
  const [b] = await db.select({ id: batches.id }).from(batches).where(eq(batches.id, requested));
  return b?.id ?? null;
}
