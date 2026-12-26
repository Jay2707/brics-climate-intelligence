import { flowEdges, type Flow } from "@/core/flow";
import { follow } from "@/engine/bus";
import { liveAgent, startLive } from "@/server/agents";
import { body, HttpError, limit, route, sse } from "@/server/http";
import { z } from "zod";

/** Agents whose words are the answer as is, so their tokens can be shown while they arrive. */
const speakers = (flow: Flow) => new Set(flowEdges(flow).filter((e) => {
  const to = flow.nodes.find((n) => n.id === e.target);
  return to?.kind === "output" && to.config.template.trim() === "{{last}}" && flow.nodes.find((n) => n.id === e.source)?.kind === "agent";
}).map((e) => e.source));

/* The public chat page. Strangers see progress and the answer. Prompts, tool calls, costs and
   error details stay in the studio. */
export const POST = route(async (req, p) => {
  const live = await liveAgent(p.slug);
  if (!live?.agent.publicChat) throw new HttpError(404, "This agent is not open to the public");
  const { input, conversationId } = await body(req, z.object({ input: z.string().trim().min(1).max(4000), conversationId: z.uuid().optional() }));
  const visitor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  await limit(`chat:${live.agent.id}:${visitor}`, 12);
  await limit(`chat:${live.agent.id}`, 120); // holds even if the visitor address is forged
  const run = await startLive(live, input, "chat", conversationId);
  const speaks = speakers(live.flow);
  const label = (id: string) => live.flow.nodes.find((n) => n.id === id)?.label ?? id;

  return sse(async function* (signal) {
    yield { data: { type: "start", conversationId: run.conversationId } };
    for await (const item of follow(run.id, "0", signal)) {
      const e = item?.event;
      if (!e) yield null;
      else if (e.type === "node.started") yield { data: { type: "step", label: label(e.node) } };
      else if (e.type === "model.started" && speaks.has(e.node)) yield { data: { type: "reset" } };
      else if (e.type === "token" && speaks.has(e.node)) yield { data: { type: "token", text: e.text } };
      else if (e.type === "run.waiting") yield { data: { type: "waiting" } };
      else if (e.type === "run.resumed") yield { data: { type: "resumed" } };
      else if (e.type === "run.finished") yield { data: { type: "done", output: e.status === "done" ? e.output : null } };
    }
  }, req);
});
