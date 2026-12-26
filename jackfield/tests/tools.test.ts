import { agents, db, runs, toolCalls } from "@/db";
import { STARTERS } from "@/core/starters";
import type { NewRunEvent } from "@/core/events";
import { guardedFetch, isInternal } from "@/engine/net";
import type { Tool } from "@/engine/tools";
import { runTool } from "@/engine/tools/run-tool";
import { runJavaScript } from "@/engine/tools/sandbox";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeAll, describe, expect, test, vi } from "vitest";

let runId = "";
let agentId = "";
beforeAll(async () => {
  const flow = STARTERS[0]!.flow;
  const [a] = await db.insert(agents).values({ slug: "tools-test", name: "t", draft: flow }).returning();
  agentId = a!.id;
  const [r] = await db.insert(runs).values({ agentId, flow, input: "", conversationId: "c", source: "studio", status: "running" }).returning();
  runId = r!.id;
});

const make = (over: Partial<Tool> = {}) => {
  const run = vi.fn(async () => "fine");
  return { run, tool: { name: "pay", description: "", source: "test", readOnly: false, schema: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] }, run, ...over } as Tool };
};
const go = async (id: string, tool: Tool | undefined, args: Record<string, unknown>, policy: "auto" | "ask" = "auto", decision?: { approve: boolean; note: string }) => {
  const events: NewRunEvent[] = [];
  const message = await runTool({ runId, agentId, node: "n", signal: new AbortController().signal, emit: async (e) => events.push(e) }, { id, name: "pay", args }, tool, policy, decision);
  return { message, events };
};

describe("tool pipeline", () => {
  test("bad arguments never reach the tool", async () => {
    const { run, tool } = make();
    const { message } = await go("bad", tool, { amount: "lots" });
    expect(run).not.toHaveBeenCalled();
    expect(message).toMatchObject({ status: "error", content: expect.stringContaining("amount") });
  });
  test("a call that needs approval does not run without one", async () => {
    const { run, tool } = make();
    expect((await go("no-answer", tool, { amount: 1 }, "ask")).message.text).toContain("declined");
    expect((await go("declined", tool, { amount: 1 }, "ask", { approve: false, note: "too much" })).message.text).toContain("too much");
    expect(run).not.toHaveBeenCalled();
    await go("approved", tool, { amount: 1 }, "ask", { approve: true, note: "" });
    expect(run).toHaveBeenCalledOnce();
  });
  test("a finished call is replayed from the journal, not repeated", async () => {
    const { run, tool } = make();
    await go("once", tool, { amount: 1 });
    expect((await go("once", tool, { amount: 1 })).message.text).toBe("fine");
    expect(run).toHaveBeenCalledOnce();
  });
  test("a side effect cut off by a crash is reported, not repeated. A read is just retried", async () => {
    await db.insert(toolCalls).values([{ runId, callId: "cut", tool: "pay", status: "started" }, { runId, callId: "cut-read", tool: "pay", status: "started" }]);
    const { run, tool } = make();
    expect((await go("cut", tool, { amount: 1 })).message.text).toContain("outcome is unknown");
    expect(run).not.toHaveBeenCalled();
    expect((await go("cut-read", { ...tool, readOnly: true }, { amount: 1 })).message.text).toBe("fine");
  });
  test("a tool that throws becomes a result the model can read", async () => {
    const { tool } = make({ run: async () => { throw new Error("card expired"); } });
    const { message, events } = await go("throws", tool, { amount: 1 });
    expect(message).toMatchObject({ status: "error", content: "Error: card expired" });
    expect(events.at(-1)).toMatchObject({ type: "tool.finished", ok: false });
  });
});

describe("sandbox", () => {
  test("returns logs and the last value", async () => {
    expect(await runJavaScript("console.log('hi', {a: 1}); [1, 2, 3].reduce((a, b) => a + b)")).toBe('hi {"a":1}\n6');
  });
  test("has no way out", async () => {
    expect(await runJavaScript("[typeof process, typeof require, typeof fetch, typeof globalThis.constructor.constructor('return process')].join()").catch((e: Error) => e.message)).toMatch(/not defined|undefined/);
  });
  test("stops endless loops and runaway memory", async () => {
    await expect(runJavaScript("for (;;) {}")).rejects.toThrow("Stopped after");
    await expect(runJavaScript("const a = []; for (;;) a.push('x'.repeat(1e6) + a.length)")).rejects.toThrow();
  });
});

describe("network guard", () => {
  test.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "172.20.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"])("%s is internal", (ip) => expect(isInternal(ip)).toBe(true));
  test.each(["1.1.1.1", "172.32.0.1", "2606:4700::1111"])("%s is public", (ip) => expect(isInternal(ip)).toBe(false));

  test("refuses private addresses however they are written", async () => {
    const hit = vi.fn();
    const server = createServer((_, res) => { hit(); res.end("secret"); }).listen(0);
    const { port } = server.address() as AddressInfo;
    for (const host of ["localhost", "127.0.0.1", "[::1]", "2130706433", "0x7f.1", "[::ffff:127.0.0.1]"]) {
      await expect(guardedFetch(`http://${host}:${port}/`), host).rejects.toThrow();
    }
    await expect(guardedFetch("file:///etc/passwd")).rejects.toThrow("not allowed");
    expect(hit).not.toHaveBeenCalled();
    server.close();
  });
});
