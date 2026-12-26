import { db, memories } from "@/db";
import { recall, remember } from "@/engine/memory";
import { body, HttpError, studio, uuid } from "@/server/http";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

/** Everything an agent remembers, and what it would recall for ?q=. */
export const GET = studio(async (req) => {
  const { searchParams } = new URL(req.url);
  const agentId = uuid(searchParams.get("agent") ?? undefined);
  const conversation = searchParams.get("conversation") || null;
  const q = searchParams.get("q") ?? "";
  const all = await db.select({ id: memories.id, content: memories.content, conversationId: memories.conversationId, importance: memories.importance, pinned: memories.pinned, uses: memories.uses, createdAt: memories.createdAt })
    .from(memories).where(eq(memories.agentId, agentId)).orderBy(desc(memories.pinned), desc(memories.createdAt)).limit(200);
  return { all, hits: q.trim() ? await recall(agentId, conversation, q, 8) : [] };
});
export const POST = studio(async (req) => {
  const m = await body(req, z.object({ agentId: z.uuid(), content: z.string().trim().min(1).max(500), importance: z.number().min(0).max(1).default(0.5) }));
  await remember(m.agentId, null, m.content, m.importance);
});
export const PATCH = studio(async (req) => {
  const { id, ...set } = await body(req, z.object({ id: z.uuid(), pinned: z.boolean().optional(), content: z.string().trim().min(1).max(500).optional(), importance: z.number().min(0).max(1).optional() }));
  if (set.content) {
    const [twin] = await db.select().from(memories).where(and(sql`lower(${memories.content}) = lower(${set.content})`, sql`${memories.id} <> ${id}`, sql`${memories.agentId} = (select agent_id from memories where id = ${id})`));
    if (twin) throw new HttpError(409, "This agent already remembers that");
  }
  if (Object.keys(set).length) await db.update(memories).set(set).where(eq(memories.id, id));
});
export const DELETE = studio(async (req) => { await db.delete(memories).where(eq(memories.id, (await body(req, z.object({ id: z.uuid() }))).id)); });
