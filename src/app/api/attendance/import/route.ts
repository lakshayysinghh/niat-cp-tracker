import { NextResponse } from "next/server";
import { z } from "zod";
import { todayIst } from "@/lib/attendance";
import { commitAttendanceImport, planAttendanceImport } from "@/lib/attendance-import";
import { requireApiSession } from "@/lib/auth";
import { resolveBatchId } from "@/lib/batches";
import { jsonError } from "@/lib/http";

const body = z.object({ csv: z.string().max(2_100_000), batchId: z.uuid().optional(), dryRun: z.boolean().default(true) });

/**
 * POST /api/attendance/import { csv, batchId?, dryRun (default true) }
 * Dry run: { preview } and writes nothing. Commit: { preview, result }.
 */
export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (auth instanceof Response) return auth;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "BAD_REQUEST", "Send { csv, batchId, dryRun }");
  const batchId = await resolveBatchId(parsed.data.batchId);
  if (!batchId) return jsonError(400, "UNKNOWN_BATCH", "That batch does not exist");

  const plan = await planAttendanceImport(parsed.data.csv, batchId, todayIst());
  if (!plan.ok) return jsonError(400, "INVALID_FILE", plan.error);
  if (parsed.data.dryRun) return NextResponse.json({ dryRun: true, preview: plan.preview });
  if (plan.write.length === 0) return jsonError(400, "NOTHING_TO_IMPORT", "No marks or reasons matched a student in this batch");
  const result = await commitAttendanceImport(plan, auth.adminId);
  return NextResponse.json({ dryRun: false, preview: plan.preview, result });
}
