import { follow } from "@/engine/bus";
import { authorized, runSummary, settle, startLive } from "@/server/agents";
import { body, route, sse } from "@/server/http";
import { z } from "zod";

/* The deployed agent. mode "wait" answers when the run settles, "stream" sends every event,
   "async" returns at once so the caller can poll. */
export const POST = route(async (req, p) => {
  const live = await authorized(req, p.slug);
  const { input, conversation_id, mode } = await body(req, z.object({
    input: z.string().trim().min(1).max(20_000), conversation_id: z.string().min(1).max(100).optional(), mode: z.enum(["wait", "stream", "async"]).default("wait"),
  }));
  const run = await startLive(live, input, "api", conversation_id);
  if (mode === "async") return Response.json(runSummary(run), { status: 202 });
  if (mode === "wait") return runSummary(await settle(run.id, 120_000, req.signal));
  return sse(async function* (signal) {
    yield { data: { type: "run.created", id: run.id, conversation_id: run.conversationId } };
    for await (const item of follow(run.id, "0", signal)) yield item && { id: item.id, data: item.event };
  }, req);
});
