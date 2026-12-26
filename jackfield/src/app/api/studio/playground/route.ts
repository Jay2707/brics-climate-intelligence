import type { NewRunEvent } from "@/core/events";
import { modelById } from "@/core/models";
import { refs, render } from "@/core/template";
import { db, takes, type TakeResult } from "@/db";
import { callModel, reason } from "@/engine/call-model";
import { body, HttpError, sse, studio } from "@/server/http";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";

/** Send one prompt to several models at once and stream all the answers. */
export const POST = studio(async (req) => {
  const input = await body(req, z.object({
    system: z.string().max(40_000), prompt: z.string().trim().min(1).max(40_000),
    vars: z.record(z.string(), z.string().max(20_000)), models: z.array(z.string()).min(1).max(4),
  }));
  const models = input.models.map((id) => modelById(id) ?? (() => { throw new HttpError(400, `Unknown model ${id}`); })());
  const missing = refs(input.system + input.prompt).filter((r) => !input.vars[r]);
  if (missing.length) throw new HttpError(400, `Fill in ${missing.map((m) => `{{${m}}}`).join(", ")}`);
  const system = render(input.system, input.vars).trim();
  const messages = [...(system ? [new SystemMessage(system)] : []), new HumanMessage(render(input.prompt, input.vars))];

  return sse(async function* (signal) {
    const queue: NewRunEvent[] = [];
    let ring = () => {};
    const emit = async (e: NewRunEvent) => { queue.push(e); ring(); };
    const results = models.map((model): TakeResult => ({ model: model.id, text: "", error: null, ms: 0, firstTokenMs: 0, tokensIn: 0, tokensOut: 0, usd: 0 }));
    let running = models.length;
    models.forEach((model, i) => {
      callModel({ node: model.id, call: model.id, candidates: [model], strategy: "priority", messages, signal, emit: async (e) => {
        if (e.type === "model.finished") Object.assign(results[i]!, { text: e.text, ms: e.ms, firstTokenMs: e.firstTokenMs, tokensIn: e.tokensIn, tokensOut: e.tokensOut, usd: e.usd });
        await emit(e);
      } })
        .catch((e) => { results[i]!.error = reason(e); return emit({ type: "model.failed", node: model.id, call: model.id, model: model.id, error: reason(e), next: null }); })
        .finally(() => { running--; ring(); });
    });
    while (running || queue.length) {
      if (!queue.length) await new Promise<void>((r) => { ring = r; });
      while (queue.length) yield { data: queue.shift() };
    }
    if (signal.aborted) return;
    const [take] = await db.insert(takes).values({ system: input.system, prompt: input.prompt, vars: input.vars, results }).returning();
    yield { data: { type: "take", take } };
  }, req);
});
