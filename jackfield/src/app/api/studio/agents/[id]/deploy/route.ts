import { agents, db, versions } from "@/db";
import { agentById, deploy, publicAgent } from "@/server/agents";
import { newApiKey } from "@/server/auth";
import { body, HttpError, studio, uuid } from "@/server/http";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

export const POST = studio(async (req, p) => deploy(uuid(p.id), (await body(req, z.object({ note: z.string().max(200).default("") }))).note));

/** Roll back or forward, take the agent offline, open or close the public chat, or replace the key. */
export const PATCH = studio(async (req, p) => {
  const id = uuid(p.id);
  const change = await body(req, z.object({ liveVersion: z.number().int().nullable().optional(), publicChat: z.boolean().optional(), rotateKey: z.literal(true).optional() }));
  if (change.liveVersion) {
    const [v] = await db.select().from(versions).where(and(eq(versions.agentId, id), eq(versions.number, change.liveVersion)));
    if (!v) throw new HttpError(404, "No such version");
  }
  const fresh = change.rotateKey ? newApiKey() : null;
  const set = {
    ...(change.liveVersion !== undefined ? { liveVersion: change.liveVersion } : {}),
    ...(change.publicChat !== undefined ? { publicChat: change.publicChat } : {}),
    ...(fresh ? { apiKeyHash: fresh.hash, apiKeyHint: fresh.hint } : {}),
  };
  if (Object.keys(set).length) await db.update(agents).set(set).where(eq(agents.id, id));
  return { agent: publicAgent(await agentById(id)), key: fresh?.key ?? null };
});
