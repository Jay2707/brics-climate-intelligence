import type { Flow } from "@/core/flow";
import { validate } from "@/core/validate";
import { agents, db, runs, versions } from "@/db";
import { follow } from "@/engine/bus";
import { startRun, InvalidFlow } from "@/engine/run";
import { and, desc, eq, sql } from "drizzle-orm";
import { bearer, newApiKey, same, sha256 } from "./auth";
import { HttpError, limit } from "./http";

export type Agent = typeof agents.$inferSelect;
export const publicAgent = ({ apiKeyHash: _, ...a }: Agent) => a;
export type StudioAgent = ReturnType<typeof publicAgent>;

export async function agentById(id: string): Promise<Agent> {
  const [a] = await db.select().from(agents).where(eq(agents.id, id));
  if (!a) throw new HttpError(404, "Agent not found");
  return a;
}

export async function createAgent(name: string, description: string, draft: Flow): Promise<Agent> {
  const stem = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent";
  for (let i = 1; ; i++) {
    const [a] = await db.insert(agents).values({ slug: i === 1 ? stem : `${stem}-${i}`, name, description, draft }).onConflictDoNothing().returning();
    if (a) return a;
  }
}

/** Freeze the draft as a new version and make it live. The first deploy also creates the API key. */
export async function deploy(id: string, note: string) {
  const agent = await agentById(id);
  const errors = validate(agent.draft).filter((i) => i.level === "error");
  if (errors.length) throw new InvalidFlow(errors.map((e) => e.message).join(". "));
  const fresh = agent.apiKeyHash ? null : newApiKey();
  const version = await db.transaction(async (tx) => {
    await tx.select().from(agents).where(eq(agents.id, id)).for("update"); // two deploys at once get two numbers
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${versions.number}), 0)`.mapWith(Number) }).from(versions).where(eq(versions.agentId, id));
    const number = last!.n + 1;
    await tx.insert(versions).values({ agentId: id, number, flow: agent.draft, note });
    await tx.update(agents).set({ liveVersion: number, ...(agent.liveVersion === null ? { publicChat: true } : {}), ...(fresh ? { apiKeyHash: fresh.hash, apiKeyHint: fresh.hint } : {}) }).where(eq(agents.id, id));
    return number;
  });
  return { agent: publicAgent(await agentById(id)), version, key: fresh?.key ?? null };
}

export const versionsOf = (id: string) =>
  db.select({ number: versions.number, note: versions.note, createdAt: versions.createdAt }).from(versions).where(eq(versions.agentId, id)).orderBy(desc(versions.number));

export async function liveAgent(slug: string | undefined) {
  const [row] = await db.select({ agent: agents, flow: versions.flow }).from(agents)
    .innerJoin(versions, and(eq(versions.agentId, agents.id), eq(versions.number, agents.liveVersion))).where(eq(agents.slug, slug ?? ""));
  return row;
}

/** For the public API and MCP: a live agent, the right key, and within its rate limit. */
export async function authorized(req: Request, slug: string | undefined) {
  const live = await liveAgent(slug);
  // Same answer for "no such agent" and "wrong key", so slugs cannot be probed.
  if (!live?.agent.apiKeyHash || !same(sha256(bearer(req)), live.agent.apiKeyHash)) throw new HttpError(401, "Unknown agent or API key");
  await limit(`api:${live.agent.id}`, 120);
  return live;
}

export const startLive = (live: NonNullable<Awaited<ReturnType<typeof liveAgent>>>, input: string, source: "api" | "chat" | "mcp", conversationId?: string) =>
  startRun({ agentId: live.agent.id, version: live.agent.liveVersion, flow: live.flow, input, conversationId, source });

export const runById = async (id: string) => {
  const [run] = await db.select().from(runs).where(eq(runs.id, id));
  if (!run) throw new HttpError(404, "Run not found");
  return run;
};
/** The outside view of a run. */
export const runSummary = (r: typeof runs.$inferSelect) => ({
  id: r.id, status: r.status, output: r.output, error: r.error, conversation_id: r.conversationId, version: r.version,
  usage: { input_tokens: r.tokensIn, output_tokens: r.tokensOut, usd: r.usd },
});

/** Wait until a run finishes, pauses for a person, or the time is up. */
export async function settle(id: string, ms: number, signal: AbortSignal) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  for await (const item of follow(id, "0", stop)) if (item?.event.type === "run.waiting" || item?.event.type === "run.finished") break;
  return runById(id);
}
