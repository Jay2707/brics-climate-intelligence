import type { MemoryHit } from "@/core/events";
import type { NodeOf } from "@/core/flow";
import { db, memories, messages } from "@/db";
import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Tool } from "./tools";

/* Two kinds of memory: the last few turns of this conversation, and lasting facts found by
   Postgres full-text search. Recall is ranked by three visible parts, so the memory page can
   show why a fact was picked. */

export const WEIGHTS = { match: 0.6, importance: 0.25, recency: 0.15 };
const HALF_LIFE_DAYS = 30;

export async function recentTurns(agentId: string, conversationId: string, limit: number): Promise<BaseMessage[]> {
  if (!limit) return [];
  const rows = await db.select().from(messages).where(and(eq(messages.agentId, agentId), eq(messages.conversationId, conversationId))).orderBy(desc(messages.id)).limit(limit);
  rows.reverse();
  if (rows[0]?.role === "assistant") rows.shift(); // providers want the user first
  return rows.map((m) => (m.role === "user" ? new HumanMessage(m.content) : new AIMessage(m.content)));
}

export async function recall(agentId: string, conversationId: string | null, query: string, limit: number): Promise<MemoryHit[]> {
  if (!limit) return [];
  // plainto_tsquery stems the text and joins words with AND. Any shared word is worth ranking, so use OR.
  const q = sql`replace(plainto_tsquery('english', ${query})::text, '&', '|')::tsquery`;
  const rows = await db.select({
    id: memories.id, content: memories.content, importance: memories.importance, pinned: memories.pinned,
    match: sql<number>`ts_rank(${memories.search}, ${q}, 1)`.mapWith(Number),
    ageDays: sql<number>`extract(epoch from now() - ${memories.createdAt}) / 86400`.mapWith(Number),
  }).from(memories).where(and(
    eq(memories.agentId, agentId),
    // Facts from other people's conversations are never in reach.
    conversationId === null ? isNull(memories.conversationId) : or(isNull(memories.conversationId), eq(memories.conversationId, conversationId)),
    or(eq(memories.pinned, true), sql`${memories.search} @@ ${q}`),
  )).orderBy(desc(sql`ts_rank(${memories.search}, ${q}, 1)`)).limit(100);

  const best = Math.max(...rows.map((r) => r.match), Number.EPSILON);
  return rows
    .map(({ id, content, importance, pinned, match, ageDays }): MemoryHit => {
      const parts = { match: match / best, importance, recency: 0.5 ** (ageDays / HALF_LIFE_DAYS), pinned };
      return { id, content, parts, score: WEIGHTS.match * parts.match + WEIGHTS.importance * importance + WEIGHTS.recency * parts.recency };
    })
    .sort((a, b) => Number(b.parts.pinned) - Number(a.parts.pinned) || b.score - a.score)
    .slice(0, limit);
}

export const markUsed = (hits: MemoryHit[]) =>
  hits.length ? db.update(memories).set({ uses: sql`${memories.uses} + 1` }).where(inArray(memories.id, hits.map((h) => h.id))) : null;

export async function remember(agentId: string, conversationId: string | null, content: string, importance: number) {
  await db.insert(memories).values({ agentId, conversationId, content, importance }).onConflictDoNothing();
}

export const rememberTool = (agentId: string, conversationId: string, config: NodeOf<"memory">["config"]): Tool => ({
  name: "remember",
  description: "Remember a lasting fact or preference the user states, so later conversations can use it. One fact per call.",
  source: "memory",
  readOnly: false,
  schema: {
    type: "object",
    properties: { content: { type: "string", maxLength: 500, description: "The fact, as one self-contained sentence" }, importance: { type: "number", minimum: 0, maximum: 1 } },
    required: ["content"], additionalProperties: false,
  },
  run: async ({ content, importance }) => {
    await remember(agentId, config.scope === "agent" ? null : conversationId, String(content), Number(importance ?? 0.5));
    return "Saved";
  },
});
