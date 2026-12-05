import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { batches } from "@/db/schema";
import { requireApiSession } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { isUniqueViolation } from "@/lib/sync/respond";

const body = z.object({ name: z.string().trim().min(1, "Give the batch a name").max(60) });

/** POST /api/batches { name } (admin) -> 201 { batch } */
export async function POST(request: Request) {
  const auth = await requireApiSession("admin");
  if (auth instanceof Response) return auth;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Send { name }");
  try {
    const [batch] = await db.insert(batches).values({ name: parsed.data.name }).returning();
    return NextResponse.json({ batch }, { status: 201 });
  } catch (err) {
    if (isUniqueViolation(err)) return jsonError(409, "DUPLICATE_NAME", `A batch called “${parsed.data.name}” already exists`);
    throw err;
  }
}
