import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { batches } from "@/db/schema";
import { requireApiSession } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { isUniqueViolation } from "@/lib/sync/respond";

const body = z.object({ name: z.string().trim().min(1, "Give the batch a name").max(60) });

/** PATCH /api/batches/[id] { name } (admin) -> { batch } */
export async function PATCH(request: Request, ctx: RouteContext<"/api/batches/[id]">) {
  const auth = await requireApiSession("admin");
  if (auth instanceof Response) return auth;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "NOT_FOUND", "Batch not found");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Send { name }");
  try {
    const [batch] = await db.update(batches).set({ name: parsed.data.name }).where(eq(batches.id, id)).returning();
    if (!batch) return jsonError(404, "NOT_FOUND", "Batch not found");
    return NextResponse.json({ batch });
  } catch (err) {
    if (isUniqueViolation(err)) return jsonError(409, "DUPLICATE_NAME", `A batch called “${parsed.data.name}” already exists`);
    throw err;
  }
}
