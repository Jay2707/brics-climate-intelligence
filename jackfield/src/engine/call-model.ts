import type { NewRunEvent } from "@/core/events";
import type { Strategy } from "@/core/flow";
import { costOf, estimateTokens, modelById, type Model } from "@/core/models";
import { difficulty, rank } from "@/core/routing";
import { AIMessage, HumanMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { concat } from "@langchain/core/utils/stream";
import { readHealth, recordFailure, recordSuccess } from "./health";
import { isConfigured, openStream, tagProvider } from "./providers";
import type { Choice } from "./sim";
import type { Tool } from "./tools";

export type ModelRequest = {
  node: string;
  call: string;
  candidates: Model[];
  strategy: Strategy;
  messages: BaseMessage[];
  tools?: Tool[];
  allowTools?: boolean;
  choices?: Choice[];
  signal: AbortSignal;
  emit: (e: NewRunEvent) => Promise<unknown>;
};

/** The first token must arrive within this. Thinking models can be quiet for a while. */
const FIRST_TOKEN_MS = 120_000;
const FLUSH_MS = 40;

const statusOf = (e: unknown) => (e as { status?: number })?.status ?? (e as { response?: { status?: number } })?.response?.status;
/** One readable line. LangGraph wraps failures from parallel branches, so look inside. */
export const reason = (e: unknown): string =>
  e instanceof AggregateError && e.errors.length ? [...new Set(e.errors.map(reason))].join(". ") : (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300);

/** Rank the patched models, then try them in order until one finishes. */
export async function callModel(req: ModelRequest): Promise<{ message: AIMessage; usd: number }> {
  const { emit, node, call, tools = [], allowTools = true } = req;
  const ask = req.messages.findLast((m) => m instanceof HumanMessage)?.text ?? "";
  const hard = difficulty(ask, tools.length);
  const health = await readHealth(req.candidates.map((m) => m.id));
  const promptTokens = estimateTokens(req.messages.map((m) => m.text).join("")) + estimateTokens(JSON.stringify(tools));
  const ranking = rank(req.candidates, { strategy: req.strategy, promptTokens, difficulty: hard, configured: isConfigured, health: (id) => health.get(id)! });
  await emit({ type: "model.routed", node, call, strategy: req.strategy, difficulty: hard, ranking });

  // If every circuit is open, trying the preferred model beats failing without trying.
  let queue = ranking.filter((r) => r.ok);
  if (!queue.length) queue = ranking.filter((r) => r.why.startsWith("circuit")).slice(0, 1);
  if (!queue.length) throw new Error(`No usable model: ${ranking.map((r) => `${r.name} (${r.why})`).join(", ")}`);

  const failures: string[] = [];
  for (const [i, candidate] of queue.entries()) {
    const model = modelById(candidate.model)!;
    const next = queue[i + 1];
    const start = performance.now();
    try {
      await emit({ type: "model.started", node, call, model: model.id });
      const { chunk, firstTokenMs } = await stream(req, model, tools, allowTools, next ? 0 : 2);
      const message = new AIMessage({
        content: chunk.content, tool_calls: allowTools ? chunk.tool_calls : [], invalid_tool_calls: chunk.invalid_tool_calls,
        additional_kwargs: chunk.additional_kwargs, response_metadata: chunk.response_metadata, usage_metadata: chunk.usage_metadata, id: chunk.id,
      });
      tagProvider(message, model);
      const u = chunk.usage_metadata;
      const usage = { in: u?.input_tokens ?? promptTokens, out: u?.output_tokens ?? estimateTokens(message.text), cached: u?.input_token_details?.cache_read ?? 0 };
      const usd = costOf(model, usage);
      await recordSuccess(model.id, firstTokenMs);
      await emit({ type: "model.finished", node, call, model: model.id, text: message.text, tokensIn: usage.in, tokensOut: usage.out, usd, ms: Math.round(performance.now() - start), firstTokenMs: Math.round(firstTokenMs) });
      const stop = chunk.response_metadata?.stop_reason;
      if (stop === "refusal") throw new Declined(`${model.name} declined this request`);
      return { message, usd };
    } catch (error) {
      if (req.signal.aborted) throw req.signal.reason;
      // A refusal is an answer, not an outage. Shopping it to another vendor would be wrong.
      if (error instanceof Declined) throw error;
      const status = statusOf(error);
      // A 400 is about this request, not the model's health.
      if (status !== 400 && status !== 422) await recordFailure(model.id);
      failures.push(`${model.name}: ${reason(error)}`);
      await emit({ type: "model.failed", node, call, model: model.id, error: reason(error), next: next?.model ?? null });
    }
  }
  throw new Error(failures.length === 1 ? failures[0] : `Every model failed. ${failures.join(". ")}`);
}

class Declined extends Error {}

async function stream(req: ModelRequest, model: Model, tools: Tool[], allowTools: boolean, retries: number) {
  const start = performance.now();
  const silent = new AbortController();
  const timer = setTimeout(() => silent.abort(new Error(`No response in ${FIRST_TOKEN_MS / 1000}s`)), FIRST_TOKEN_MS);
  const signal = AbortSignal.any([req.signal, silent.signal]);
  let whole: AIMessageChunk | undefined;
  let firstTokenMs = 0;
  let buffer = "";
  let flushed = performance.now();
  const flush = () => {
    if (!buffer) return;
    void req.emit({ type: "token", node: req.node, call: req.call, text: buffer });
    buffer = "";
    flushed = performance.now();
  };
  try {
    for await (const chunk of await openStream(model, { messages: req.messages, tools, allowTools, choices: req.choices, retries, signal })) {
      if (!whole) { firstTokenMs = performance.now() - start; clearTimeout(timer); }
      whole = whole ? concat(whole, chunk) : chunk;
      buffer += chunk.text;
      if (performance.now() - flushed > FLUSH_MS) flush();
    }
    flush();
  } catch (error) {
    throw silent.signal.aborted ? silent.signal.reason : error;
  } finally {
    clearTimeout(timer);
  }
  if (!whole) throw new Error("The model returned nothing");
  return { chunk: whole, firstTokenMs };
}
