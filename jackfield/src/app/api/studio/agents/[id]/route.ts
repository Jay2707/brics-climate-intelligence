import { flowSchema } from "@/core/flow";
import { agents, db } from "@/db";
import { agentById, publicAgent, versionsOf } from "@/server/agents";
import { body, HttpError, studio, uuid } from "@/server/http";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

export const GET = studio(async (_, p) => {
  const id = uuid(p.id);
  return { agent: publicAgent(await agentById(id)), versions: await versionsOf(id) };
});

export const PUT = studio(async (req, p) => {
  const id = uuid(p.id);
  const { rev, flow, ...rest } = await body(req, z.object({ rev: z.number().int(), name: z.string().trim().min(1).max(60), description: z.string().max(300), flow: flowSchema }));
  const [saved] = await db.update(agents).set({ ...rest, draft: flow, rev: sql`${agents.rev} + 1`, updatedAt: new Date() }).where(and(eq(agents.id, id), eq(agents.rev, rev))).returning({ rev: agents.rev });
  if (!saved) {
    await agentById(id); // 404 if it is gone, otherwise someone else saved first
    throw new HttpError(409, "This agent was changed in another tab. Reload to get the latest version");
  }
  return saved;
});

export const DELETE = studio(async (_, p) => { await db.delete(agents).where(eq(agents.id, uuid(p.id))); });
