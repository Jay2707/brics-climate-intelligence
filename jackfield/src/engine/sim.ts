import { env } from "@/env";
import { AIMessageChunk, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { Tool } from "./tools";

/* The dry-run model. It lets the whole platform run with no API key: it picks tools by word
   overlap, fills their arguments from the conversation, and streams an answer that says plainly
   it is not a model. Tool calls, approvals, memory, routing and traces are all real. */

export type Choice = { id: string; text: string };

const STOP = new Set("a an and are as at be by for from has have i if in is it its me my of on or our please so that the their them then there this to was we what when which who will with you your".split(" "));
const words = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

type Property = { type?: string; pattern?: string; enum?: unknown[]; default?: unknown };

/** Find a value for each required argument, or give up on the tool. */
function fill(tool: Tool, ask: string, known: Record<string, unknown>): Record<string, unknown> | null {
  const properties = (tool.schema.properties ?? {}) as Record<string, Property>;
  const args: Record<string, unknown> = {};
  for (const name of (tool.schema.required ?? []) as string[]) {
    const p = properties[name] ?? {};
    if (p.pattern) {
      const found = ask.match(new RegExp(p.pattern.replace(/^\^|\$$/g, ""), "i"))?.[0];
      if (!found) return null;
      args[name] = found.toUpperCase();
    } else if (name in known) args[name] = known[name];
    else if (p.enum) args[name] = p.enum[0];
    else if (name === "url") {
      const found = ask.match(/https?:\/\/[^\s)>"']+/)?.[0];
      if (!found) return null;
      args[name] = found;
    } else if (name === "code") {
      const sum = ask.match(/[\d.]+(?:\s*[-+*/%()]\s*[\d.()]+)+/)?.[0];
      if (!sum) return null;
      args[name] = sum;
    } else if (p.type === "string") args[name] = clip(ask, 200);
    else return null;
  }
  return args;
}

function decide(messages: BaseMessage[], tools: Tool[]): { calls: { name: string; args: Record<string, unknown> }[] } | { text: string } {
  const since = messages.findLastIndex((m) => m instanceof HumanMessage);
  const ask = messages[since]?.text ?? "";
  const results = messages.slice(since + 1).filter((m): m is ToolMessage => m instanceof ToolMessage);
  const used = new Set(results.map((r) => r.name));

  const known: Record<string, unknown> = {};
  for (const r of results) {
    try { Object.assign(known, JSON.parse(r.text)); } catch { /* prose result */ }
  }
  // compile.ts puts recalled facts above the message. They are context, not part of the request.
  const request = ask.replace(/^Facts remembered from earlier:\n[^]*?\n\n/, "");
  const wanted = words(request);
  const fits = tools
    .filter((t) => !used.has(t.name))
    .map((t) => ({ t, score: overlap(wanted, words(`${t.name.replaceAll("_", " ")} ${t.description}`)), args: fill(t, request, known) }))
    // Act only when asked for by name: "refund" for issue_refund, not just "order".
    .filter((x) => x.args && x.score > 0 && (x.t.readOnly || overlap(wanted, words(x.t.name.replaceAll("_", " "))) > 0))
    .sort((a, b) => b.score - a.score);
  // Look things up first, act on them after.
  const reads = fits.filter((x) => x.t.readOnly).slice(0, 2);
  const next = reads.length ? reads : fits.slice(0, 1);
  if (next.length) return { calls: next.map((x) => ({ name: x.t.name, args: x.args! })) };

  if (!results.length) {
    const role = messages.find((m) => m instanceof SystemMessage)?.text.split(/(?<=[.!?])\s/)[0];
    const given = ask.split("\n").filter((l) => l.trim() && !/^(Dry run|Instructions|Given):?/.test(l)).join(" ");
    return { text: ["Dry run, no model called.", role && `Instructions: ${clip(role, 160)}`, `Given: ${clip(given || "the previous step's text", 200)}`].filter(Boolean).join("\n") };
  }
  const lines = results.map((r) => `- ${r.name}: ${clip(r.text.replaceAll("\n", " "), 180)}`);
  return { text: `Dry run, no model called. A real model would write its answer from ${results.length === 1 ? "this tool result" : `these ${results.length} tool results`}:\n\n${lines.join("\n")}` };
}

export async function* simulate(messages: BaseMessage[], tools: Tool[], choices: Choice[] | undefined, signal: AbortSignal): AsyncGenerator<AIMessageChunk> {
  const ask = messages.at(-1)?.text ?? "";
  const pick = choices && [...choices].sort((a, b) => overlap(words(ask), words(b.text)) - overlap(words(ask), words(a.text)))[0];
  const plan = pick ? { text: pick.id } : decide(messages, tools);
  const usage = (out: string) => {
    const input = Math.ceil(messages.reduce((n, m) => n + m.text.length, 0) / 4);
    const output = Math.ceil(out.length / 4);
    return { input_tokens: input, output_tokens: output, total_tokens: input + output };
  };
  const pause = () => new Promise((r) => setTimeout(r, env.SIM_DELAY));

  if ("calls" in plan) {
    await pause();
    yield new AIMessageChunk({
      content: "",
      tool_call_chunks: plan.calls.map((c, index) => ({ type: "tool_call_chunk", index, id: `sim_${crypto.randomUUID().slice(0, 8)}`, name: c.name, args: JSON.stringify(c.args) })),
      usage_metadata: usage(JSON.stringify(plan.calls)),
    });
    return;
  }
  for (const word of plan.text.match(/\S+\s*/g) ?? []) {
    if (signal.aborted) throw signal.reason;
    await pause();
    yield new AIMessageChunk({ content: word });
  }
  yield new AIMessageChunk({ content: "", usage_metadata: usage(plan.text) });
}
