import { modelById } from "@/core/models";
import { openStream, portable, tagProvider } from "@/engine/providers";
import type { Tool } from "@/engine/tools";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type AIMessageChunk } from "@langchain/core/messages";
import { concat } from "@langchain/core/utils/stream";
import { afterEach, describe, expect, test, vi } from "vitest";

/* No live keys here. These pin the request each provider is sent and check that its documented
   stream format comes back as the same message shape. */

const lookup: Tool = {
  name: "lookup", description: "Look something up", source: "test", readOnly: true, run: async () => "",
  schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
};
const sse = (events: unknown[], named = false) =>
  new Response(events.map((e) => `${named ? `event: ${(e as { type: string }).type}\n` : ""}data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

async function call(id: string, reply: Response, over: Partial<Parameters<typeof openStream>[1]> = {}) {
  const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply);
  let whole: AIMessageChunk | undefined;
  const stream = await openStream(modelById(id)!, { messages: [new SystemMessage("Be brief."), new HumanMessage("Find 7")], tools: [lookup], allowTools: true, retries: 0, signal: new AbortController().signal, ...over });
  for await (const c of stream) whole = whole ? concat(whole, c) : c;
  const [input, init] = sent.mock.calls[0]!;
  const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : "");
  return { message: whole!, url: String(input instanceof Request ? input.url : input), body: JSON.parse(String(raw)) as Record<string, unknown> };
}
afterEach(() => vi.restoreAllMocks());

const claudeReply = () => sse([
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, cache_read_input_tokens: 80, cache_creation_input_tokens: 0, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "lookup", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"id":"7"}' } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 12 } },
  { type: "message_stop" },
], true);

describe("wire format", () => {
  test("Claude: no sampling parameters, prefix cached, tools declared, tool call parsed", async () => {
    const { body, message } = await call("anthropic/claude-opus-5-6", claudeReply());
    expect(body).toMatchObject({ model: "claude-opus-5-6", stream: true, max_tokens: 16000, cache_control: { type: "ephemeral" }, tool_choice: { type: "auto" } });
    for (const banned of ["temperature", "top_p", "top_k"]) expect(body[banned]).toBeUndefined();
    expect((body.thinking as { type?: string } | undefined)?.type ?? "adaptive").toBe("adaptive");
    expect(message.tool_calls).toMatchObject([{ name: "lookup", args: { id: "7" }, id: "t1" }]);
    expect(message.usage_metadata).toMatchObject({ input_tokens: 100, output_tokens: 12, input_token_details: { cache_read: 80 } });
  });
  test("Claude: on the last turn tools stay declared but calling is off", async () => {
    const { body } = await call("anthropic/claude-sonnet-5-6", claudeReply(), { allowTools: false });
    expect(body.tools).toHaveLength(1);
    expect(body.tool_choice).toEqual({ type: "none" });
  });
  test("Claude: a signed thinking block goes back exactly as it came", async () => {
    const first = await call("anthropic/claude-opus-5-6", claudeReply());
    vi.restoreAllMocks();
    const turn = new AIMessage({ content: first.message.content, tool_calls: first.message.tool_calls, response_metadata: { jackfield_provider: "anthropic" } });
    const { body } = await call("anthropic/claude-opus-5-6", claudeReply(), { messages: [new HumanMessage("Find 7"), turn, new ToolMessage({ tool_call_id: "t1", name: "lookup", content: "seven" })] });
    const sent = (body.messages as { content: { type: string }[] }[])[1]!.content;
    expect(sent).toMatchObject([{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "t1", name: "lookup", input: { id: "7" } }]);
  });
  test("OpenAI: streams text and usage", async () => {
    const { body, message } = await call("openai/gpt-6.2-sol", sse([
      { id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "Found" }, finish_reason: null }] },
      { id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { content: " it" }, finish_reason: "stop" }] },
      { id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [], usage: { prompt_tokens: 30, completion_tokens: 2, total_tokens: 32 } },
    ]));
    expect(body).toMatchObject({ model: "gpt-6.2-sol", stream: true, tool_choice: "auto" });
    expect(body.temperature).toBeUndefined();
    expect(message.text).toBe("Found it");
    expect(message.usage_metadata).toMatchObject({ input_tokens: 30, output_tokens: 2 });
  });
  test("Gemini: function declaration sent, function call parsed", async () => {
    const { url, body, message } = await call("google/gemini-3.8-flash", sse([
      { candidates: [{ index: 0, content: { role: "model", parts: [{ functionCall: { name: "lookup", args: { id: "7" } } }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 } },
    ]));
    expect(url).toContain("gemini-3.8-flash:streamGenerateContent");
    expect(JSON.stringify(body.tools)).toContain('"lookup"');
    expect(message.tool_calls).toMatchObject([{ name: "lookup", args: { id: "7" } }]);
  });
});

test("switching provider mid-thread restates foreign turns as text and leaves native ones alone", () => {
  const claude = new AIMessage({ content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "Checking." }], tool_calls: [{ id: "t1", name: "lookup", args: { id: "7" } }] });
  tagProvider(claude, modelById("anthropic/claude-opus-5-6")!);
  const history = [new HumanMessage("Find 7"), claude, new ToolMessage({ tool_call_id: "t1", name: "lookup", content: "seven" })];
  expect(portable(history, "anthropic")).toEqual(history);
  const moved = portable(history, "openai");
  expect(moved.map((m) => m.text)).toEqual(["Find 7", 'Checking.\n[Called lookup with {"id":"7"}]', "[Result of lookup]\nseven"]);
  expect((moved[1] as AIMessage).tool_calls).toEqual([]);
});
