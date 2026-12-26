import { pool } from "@/db";
import { redis } from "@/db/redis";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await Promise.all([pool.query("select 1"), redis.ping()]);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
