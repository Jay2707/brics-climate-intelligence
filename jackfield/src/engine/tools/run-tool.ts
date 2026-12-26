import type { NewRunEvent, ToolStage } from "@/core/events";
import { db, toolCalls } from "@/db";
import { redis } from "@/db/redis";
import { ToolMessage } from "@langchain/core/messages";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { reason } from "../call-model";
import type { Policy, Tool } from ".";

/* Every tool call, whatever its source, goes through the same stages:
   validate, approve, journal, limit, execute, clip. A failure at any stage becomes a result the
   model can read and recover from. It never ends the run. */

const TIMEOUT_MS = 30_000;
const PER_MINUTE = 60;
const MAX_RESULT = 16_000;

export type Call = { id: string; name: string; args: Record<string, unknown> };
export type Decision = { approve: boolean; note: string };
type Context = { runId: string; agentId: string; node: string; signal: AbortSignal; emit: (e: NewRunEvent) => Promise<unknown> };

class Refused extends Error {}

export async function runTool(ctx: Context, call: Call, tool: Tool | undefined, policy: Policy, decision?: Decision): Promise<ToolMessage> {
  const stages: ToolStage[] = [];
  const stage = async <T>(name: ToolStage["name"], work: () => Promise<T> | T, note?: (value: T) => string | undefined): Promise<T> => {
    const start = performance.now();
    try {
      const value = await work();
      stages.push({ name, ms: Math.round(performance.now() - start), note: note?.(value) });
      return value;
    } catch (error) {
      stages.push({ name, ms: Math.round(performance.now() - start), note: reason(error) });
      throw error;
    }
  };
  const row = and(eq(toolCalls.runId, ctx.runId), eq(toolCalls.callId, call.id));
  let journaled = false;
  let ok = true;
  let result: string;

  await ctx.emit({ type: "tool.started", node: ctx.node, call: call.id, tool: call.name, source: tool?.source ?? "unknown", args: call.args });
  try {
    if (!tool) throw new Refused(`There is no tool named "${call.name}"`);
    await stage("validate", () => check(tool, call.args));
    await stage("approve", () => {
      if (policy === "ask" && !decision?.approve) throw new Refused(`The operator declined this call.${decision?.note ? ` Their note: ${decision.note}` : ""}`);
    }, () => (policy === "ask" ? "approved by operator" : "automatic"));

    const before = await stage("journal", async () => {
      const [mine] = await db.insert(toolCalls).values({ runId: ctx.runId, callId: call.id, tool: call.name, status: "started" }).onConflictDoNothing().returning();
      return mine ? null : (await db.select().from(toolCalls).where(row))[0]!;
    }, (r) => (r ? `seen before: ${r.status}` : undefined));

    if (before && before.status !== "started") {
      ok = before.status === "ok";
      result = before.result ?? "";
    } else if (before && !tool.readOnly) {
      // The worker died mid-call. It may or may not have taken effect, so do not repeat it.
      throw new Error("A crash interrupted this call and its outcome is unknown. It was not repeated. Check the current state before trying again");
    } else {
      journaled = true;
      await stage("limit", async () => {
        const window = `limit:tool:${ctx.agentId}:${call.name}:${Math.floor(Date.now() / 60_000)}`;
        const [[, count]] = (await redis.multi().incr(window).expire(window, 120).exec()) as [[null, number], unknown];
        if (count > PER_MINUTE) throw new Error(`Rate limit: ${PER_MINUTE} calls a minute`);
      });
      const raw = await stage("execute", () => tool.run(call.args, AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)])));
      result = await stage("clip", () => (raw.length > MAX_RESULT ? `${raw.slice(0, MAX_RESULT)}\n[cut: ${raw.length - MAX_RESULT} more characters]` : raw), (r) => (r === raw ? undefined : "shortened"));
    }
  } catch (error) {
    if (ctx.signal.aborted) throw ctx.signal.reason;
    ok = false;
    result = error instanceof Refused ? error.message : `Error: ${reason(error)}`;
  }
  if (journaled) await db.update(toolCalls).set({ status: ok ? "ok" : "error", result }).where(row);
  await ctx.emit({ type: "tool.finished", node: ctx.node, call: call.id, ok, result, stages });
  return new ToolMessage({ tool_call_id: call.id, name: call.name, content: result, status: ok ? "success" : "error" });
}

const validators = new WeakMap<Tool["schema"], z.ZodType | null>();
function check(tool: Tool, args: unknown) {
  if (!validators.has(tool.schema)) {
    let schema: z.ZodType | null = null;
    // A server can publish a schema outside what zod reads. It still validates on its own side.
    try { schema = z.fromJSONSchema(tool.schema as Parameters<typeof z.fromJSONSchema>[0]); } catch { /* unsupported keyword */ }
    validators.set(tool.schema, schema);
  }
  const result = validators.get(tool.schema)?.safeParse(args);
  if (result && !result.success) throw new Error(`Invalid arguments. ${result.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`);
}
