import { agentById } from "@/server/agents";
import { startRun } from "@/engine/run";
import { body, studio, uuid } from "@/server/http";
import { z } from "zod";

/** Run the saved draft. */
export const POST = studio(async (req, p) => {
  const { input, conversationId } = await body(req, z.object({ input: z.string().trim().min(1).max(20_000), conversationId: z.uuid().optional() }));
  const agent = await agentById(uuid(p.id));
  const run = await startRun({ agentId: agent.id, version: null, flow: agent.draft, input, conversationId, source: "studio" });
  return { id: run.id, conversationId: run.conversationId };
});
