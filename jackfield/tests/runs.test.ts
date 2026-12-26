import { foldRun } from "@/core/events";
import type { Flow } from "@/core/flow";
import { STARTERS } from "@/core/starters";
import { agents, approvals, db, memories, messages, pool, runs, toolCalls } from "@/db";
import { redis } from "@/db/redis";
import { follow, storedEvents } from "@/engine/bus";
import { recall, remember } from "@/engine/memory";
import { cancel, decide, executeRun, InvalidFlow, startRun, sweep } from "@/engine/run";
import { eq } from "drizzle-orm";
import { spawn } from "node:child_process";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

const never = new AbortController().signal;
const ids: Record<string, string> = {};
const flowOf = (slug: string): Flow => structuredClone(STARTERS.find((s) => s.id === slug)!.flow);

beforeEach(async () => {
  await redis.flushdb();
  if (Object.keys(ids).length) return;
  for (const s of STARTERS) ids[s.id] = (await db.insert(agents).values({ slug: s.id, name: s.name, draft: s.flow }).returning())[0]!.id;
});
afterAll(async () => { redis.disconnect(); await pool.end(); });

const start = (slug: string, input: string, over: { flow?: Flow; conversationId?: string } = {}) =>
  startRun({ agentId: ids[slug]!, version: null, flow: over.flow ?? flowOf(slug), input, conversationId: over.conversationId, source: "studio" });
const view = async (id: string) => foldRun(await storedEvents(id));
const row = async (id: string) => (await db.select().from(runs).where(eq(runs.id, id)))[0]!;
const REFUND = "My order A-1042 arrived broken, I want a refund";

describe("orchestration", () => {
  test("parallel branches both run and the join runs once, after both", async () => {
    const run = await start("research-desk", "Postgres or managed?");
    await executeRun(run.id, never);
    const v = await view(run.id);
    expect(v.status).toBe("done");
    expect(v.nodes.editor!.laps).toBe(1);
    const events = await storedEvents(run.id);
    const at = (type: string, node: string) => events.findIndex((e) => e.type === type && "node" in e && e.node === node);
    expect(at("node.started", "editor")).toBeGreaterThan(Math.max(at("node.finished", "advocate"), at("node.finished", "skeptic")));
  });
  test("a loop leaves by its lap limit", async () => {
    const run = await start("draft-and-critique", "Announce it");
    await executeRun(run.id, never);
    expect((await view(run.id)).nodes).toMatchObject({ writer: { laps: 3 }, critic: { laps: 3 }, final: { laps: 1 } });
  });
  test("a model that is down is passed over, then skipped once its circuit opens", async () => {
    const flow = flowOf("triage");
    for (const n of flow.nodes) if (n.kind === "agent") n.config.strategy = "priority";
    const failures = async () => {
      const run = await start("triage", "The export crashes with an error", { flow });
      await executeRun(run.id, never);
      expect((await view(run.id)).status).toBe("done");
      return (await storedEvents(run.id)).filter((e) => e.type === "model.failed").length;
    };
    expect([await failures(), await failures(), await failures()]).toEqual([2, 1, 0]);
  });
  test("a flow that cannot run is refused before it is queued", async () => {
    const flow = flowOf("support-desk");
    flow.edges = flow.edges.filter((e) => e.targetPort !== "model");
    await expect(start("support-desk", "hi", { flow })).rejects.toThrow(InvalidFlow);
  });
  test("the spending limit stops a run", async () => {
    const flow = flowOf("research-desk");
    const run = await start("research-desk", "x", { flow });
    await db.insert((await import("@/db")).runEvents).values({ runId: run.id, event: { at: 0, type: "model.finished", node: "n", call: "c", model: "m", text: "", tokensIn: 1, tokensOut: 1, usd: 9, ms: 1, firstTokenMs: 1 } });
    await executeRun(run.id, never);
    expect(await row(run.id)).toMatchObject({ status: "failed", error: expect.stringContaining("spending limit"), usd: 9 });
  });
});

describe("approvals", () => {
  test("a refund waits, frees the worker, then happens once", async () => {
    const run = await start("support-desk", REFUND);
    const done = executeRun(run.id, never);
    // Whoever hears "waiting" must also read it: the API answers from the row at that moment.
    for await (const item of follow(run.id, "0", AbortSignal.timeout(10_000))) if (item?.event.type === "run.waiting") break;
    expect((await row(run.id)).status).toBe("waiting");
    await done;
    const [ask] = (await view(run.id)).approvals;
    expect(ask).toMatchObject({ kind: "tool", title: "issue_refund", args: { order_id: "A-1042", amount: 89.5 } });
    expect(await db.select().from(toolCalls).where(eq(toolCalls.tool, "issue_refund"))).toHaveLength(0);

    expect(await decide(run.id, ask!.id, true, "")).toBe(true);
    expect(await decide(run.id, ask!.id, false, "")).toBe(false); // the first answer stands
    await executeRun(run.id, never);
    expect(await row(run.id)).toMatchObject({ status: "done", output: expect.stringContaining('"refunded":89.5') });
  });
  test("declining tells the model why and the run still finishes", async () => {
    const run = await start("support-desk", REFUND);
    await executeRun(run.id, never);
    await decide(run.id, (await view(run.id)).approvals[0]!.id, false, "Ask for a photo first");
    await executeRun(run.id, never);
    expect((await row(run.id)).output).toContain("Ask for a photo first");
  });
  test("two gates open at once can be answered in any order", async () => {
    const flow = flowOf("research-desk");
    for (const [from, id] of [["advocate", "gate1"], ["skeptic", "gate2"]] as const) {
      flow.nodes.push({ kind: "approval", id, label: id, position: { x: 0, y: 0 }, config: { question: "ok?" } });
      flow.edges = flow.edges.filter((e) => !(e.source === from && e.target === "editor"));
      flow.edges.push({ id: `${from}-${id}`, source: from, sourcePort: "out", target: id, targetPort: "in" }, { id: `${id}-e`, source: id, sourcePort: "approved", target: "editor", targetPort: "in" });
    }
    const run = await start("research-desk", "x", { flow });
    await executeRun(run.id, never);
    expect((await view(run.id)).approvals.map((a) => a.node).sort()).toEqual(["gate1", "gate2"]);
    await decide(run.id, "gate2#1", true, "");
    await executeRun(run.id, never);
    expect((await row(run.id)).status).toBe("waiting");
    await decide(run.id, "gate1#1", true, "");
    await executeRun(run.id, never);
    const v = await view(run.id);
    expect(v).toMatchObject({ status: "done", nodes: { editor: { laps: 1 } } });
  });
  test("a waiting run can be cancelled", async () => {
    const run = await start("support-desk", REFUND);
    await executeRun(run.id, never);
    await cancel(run.id);
    expect((await row(run.id)).status).toBe("cancelled");
  });
});

describe("durability", () => {
  const worker = () => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/worker/index.ts"], { env: { ...process.env, SIM_DELAY: "60" }, stdio: "ignore" });
    return child;
  };
  const until = async (check: () => Promise<boolean>, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!(await check())) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 100)); }
  };

  test("kill -9 a worker mid-run: another finishes it without repeating finished steps", async () => {
    const run = await start("draft-and-critique", "Announce the change");
    const first = worker();
    await until(async () => (await storedEvents(run.id)).some((e) => e.type === "node.finished" && e.node === "writer"));
    await until(async () => (await storedEvents(run.id)).some((e) => e.type === "model.started" && e.node === "critic"));
    first.kill("SIGKILL");
    const second = worker();
    await until(async () => (await row(run.id)).status === "done", 60_000);
    second.kill("SIGTERM");

    const events = await storedEvents(run.id);
    expect(events.some((e) => e.type === "run.resumed" && e.why === "recovered")).toBe(true);
    expect((await row(run.id)).crashes).toBe(1);
    expect(foldRun(events).nodes).toMatchObject({ writer: { laps: 3 }, critic: { laps: 3 } });
    expect(events.filter((e) => e.type === "node.finished" && e.node === "writer")).toHaveLength(3);
  }, 90_000);

  test("a run keeps going after Redis is wiped", async () => {
    const run = await start("research-desk", "x");
    await redis.flushdb();
    await db.update(runs).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(runs.id, run.id));
    await sweep();
    expect(await redis.rpop("runs:ready")).toBe(run.id);
  });
  test("a wake-up delivered twice runs once", async () => {
    const run = await start("research-desk", "x");
    await Promise.all([executeRun(run.id, never), executeRun(run.id, never)]);
    expect((await storedEvents(run.id)).filter((e) => e.type === "run.started")).toHaveLength(1);
  });
});

describe("memory", () => {
  test("recall ranks matches, and never reaches into another conversation", async () => {
    const a = ids["support-desk"]!;
    await remember(a, "mira", "Mira prefers refunds as store credit", 0.8);
    await remember(a, "tomas", "Tomás prefers refunds to his card", 0.8);
    await remember(a, null, "Refunds over $100 need a photo", 0.5);
    await remember(a, "mira", "MIRA prefers refunds as store credit", 0.8); // same fact
    const hits = await recall(a, "mira", "how does she like her refund?", 5);
    expect(hits.map((h) => h.content).sort()).toEqual(["Mira prefers refunds as store credit", "Refunds over $100 need a photo"]);
    expect(hits[0]!.score).toBeGreaterThanOrEqual(hits[1]!.score);
    expect(await recall(a, "mira", "'; drop table memories; -- !!! & |", 5)).toEqual([]);
    await db.delete(memories);
  });
  test("recalled facts are context for the dry run, not part of what it is asked", async () => {
    await remember(ids["support-desk"]!, null, "A refund over $100 needs a photo", 0.9);
    const run = await start("support-desk", REFUND);
    await executeRun(run.id, never);
    const v = await view(run.id);
    expect(v.steps[0]!.title).toBe("Recalled 1");
    expect(v.approvals[0]!.args).toMatchObject({ reason: REFUND });
    await db.delete(memories);
  });
  test("a finished run becomes conversation history for the next one", async () => {
    const run = await start("support-desk", "Where is order A-1043?", { conversationId: "chat-1" });
    await executeRun(run.id, never);
    const saved = await db.select().from(messages).where(eq(messages.conversationId, "chat-1"));
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(await db.select().from(approvals).where(eq(approvals.runId, run.id))).toHaveLength(0);
  });
});
