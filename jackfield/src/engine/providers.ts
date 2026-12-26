import { apiName, PROVIDERS, type Model } from "@/core/models";
import { env } from "@/env";
import { ChatAnthropic } from "@langchain/anthropic";
import { AIMessage, HumanMessage, ToolMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { simulate, type Choice } from "./sim";
import type { Tool } from "./tools";

export type StreamRequest = { messages: BaseMessage[]; tools: Tool[]; allowTools: boolean; choices?: Choice[]; retries: number; signal: AbortSignal };

export const isConfigured = (model: Model) => {
  const name = PROVIDERS[model.provider].env;
  return name === null || Boolean(env[name]);
};

/** One streaming interface over every provider. Adding one means adding a case here and a line in core/models.ts. */
export async function openStream(model: Model, req: StreamRequest): Promise<AsyncIterable<AIMessageChunk>> {
  const messages = portable(req.messages, model.provider);
  const tools = req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.schema } }));
  const { signal } = req;
  // Tools stay declared even when calling is off: providers reject a history with tool calls and no tools.
  const bind = tools.length ? { tool_choice: req.allowTools ? "auto" : "none" } : {};

  // No sampling parameters anywhere: current Claude models reject them.
  switch (model.provider) {
    case "anthropic": {
      const llm = new ChatAnthropic({ model: apiName(model), apiKey: env.ANTHROPIC_API_KEY, maxTokens: 16_000, maxRetries: req.retries });
      // Every turn of a tool loop resends the prefix, so cache it.
      return llm.bindTools(tools, bind).stream(messages, { signal, cache_control: { type: "ephemeral" } });
    }
    case "openai":
      return new ChatOpenAI({ model: apiName(model), apiKey: env.OPENAI_API_KEY, maxRetries: req.retries }).bindTools(tools, bind).stream(messages, { signal });
    case "google":
      return new ChatGoogleGenerativeAI({ model: apiName(model), apiKey: env.GOOGLE_API_KEY, maxRetries: req.retries }).bindTools(tools, bind).stream(messages, { signal });
    case "local":
      return new ChatOpenAI({ model: env.LOCAL_LLM_MODEL, apiKey: "local", configuration: { baseURL: env.LOCAL_LLM_URL }, maxRetries: req.retries }).bindTools(tools, bind).stream(messages, { signal });
    case "sim":
      if (model.id === "sim/outage") throw Object.assign(new Error("503 Service Unavailable (rehearsed)"), { status: 503 });
      return simulate(messages, req.allowTools ? req.tools : [], req.choices, signal);
  }
}

const PROVIDER_TAG = "jackfield_provider";
export const tagProvider = (m: AIMessage, model: Model) => { m.response_metadata = { ...m.response_metadata, [PROVIDER_TAG]: model.provider }; };

/** Make a history readable by another provider. Reasoning blocks and call signatures are only
 *  valid where they were made, so turns written by a different provider are restated as text.
 *  Turns written by this provider pass through untouched. */
export function portable(messages: BaseMessage[], provider: string): BaseMessage[] {
  const restated = new Set<string>();
  return messages.map((m) => {
    if (AIMessage.isInstance(m) && m.response_metadata[PROVIDER_TAG] && m.response_metadata[PROVIDER_TAG] !== provider) {
      const calls = (m.tool_calls ?? []).map((c) => { restated.add(c.id!); return `[Called ${c.name} with ${JSON.stringify(c.args)}]`; });
      return new AIMessage([m.text, ...calls].filter(Boolean).join("\n"));
    }
    if (ToolMessage.isInstance(m) && restated.has(m.tool_call_id)) return new HumanMessage(`[Result of ${m.name}]\n${m.text}`);
    return m;
  });
}
