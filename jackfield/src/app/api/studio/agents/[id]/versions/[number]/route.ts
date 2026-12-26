import { db, versions } from "@/db";
import { HttpError, studio, uuid } from "@/server/http";
import { and, eq } from "drizzle-orm";

export const GET = studio(async (_, p) => {
  const [v] = await db.select().from(versions).where(and(eq(versions.agentId, uuid(p.id)), eq(versions.number, Number(p.number) || 0)));
  if (!v) throw new HttpError(404, "No such version");
  return v;
});
