import type { ApprovalRequest } from "@/core/events";
import type { Flow } from "@/core/flow";
import { hasErrors, validate } from "@/core/validate";
import { approvals, db, messages, pool, runEvents, runs } from "@/db";
import { redis } from "@/db/redis";
import { Command, GraphRecursionError } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { Emitter } from "./bus";
import { reason } from "./call-model";
import { compile, type Decisions, type Pause } from "./compile";

/* Who owns a run is decided in Postgres. Redis only carries the wake-up, so losing Redis loses
   no work, and delivering a wake-up twice does no harm.

   queued -> running -> done | failed | cancelled
               |  ^
               v  |
             waiting (for an approval) */

export const READY = "runs:ready";
const LEASE_SECONDS = 10;
const MAX_CRASHES = 5;
const saver = new PostgresSaver(pool);
export const setupCheckpoints = () => saver.setup();

const lease = sql`now() + make_interval(secs => ${LEASE_SECONDS})`;
const wake = (runId: string) => redis.lpush(READY, runId);

export class InvalidFlow extends Error {}

type NewRun = { agentId: string; version: number | null; flow: Flow; input: string; conversationId?: string; source: typeof runs.$inferSelect["source"] };

export async function startRun(r: NewRun) {
  const errors = validate(r.flow).filter((i) => i.level === "error");
  if (hasErrors(errors)) throw new InvalidFlow(errors.map((e) => e.message).join(". "));
  const [run] = await db.insert(runs).values({ ...r, conversationId: r.conversationId ?? crypto.randomUUID() }).returning();
  await wake(run!.id); // if this is lost, the sweeper picks the run up
  return run!;
}

/** Answer one approval. Returns false if it was already answered. */
export async function decide(runId: string, id: string, approve: boolean, note: string): Promise<boolean> {
  const [row] = await db.update(approvals).set({ approve, note, decidedAt: new Date() })
    .where(and(eq(approvals.runId, runId), eq(approvals.id, id), sql`${approvals.approve} is null`)).returning();
  if (!row) return false;
  await new Emitter(runId).emit({ type: "approval.decided", id, approve, note });
  await wake(runId);
  return true;
}

export async function cancel(runId: string) {
  const [run] = await db.update(runs).set({ cancelRequested: true }).where(eq(runs.id, runId)).returning();
  // A running run stops at its next heartbeat. Otherwise nobody owns it, so close it here.
  if (run && (run.status === "queued" || run.status === "waiting")) await close(runId, new Emitter(runId), "cancelled", null, null);
}

async function close(runId: string, bus: Emitter, status: "done" | "failed" | "cancelled", output: string | null, error: string | null) {
  await db.transaction(async (tx) => {
    const [run] = await tx.update(runs)
      .set({ status, output, error, leaseUntil: null, finishedAt: new Date(), ...(await totals(runId)) })
      .where(and(eq(runs.id, runId), inArray(runs.status, ["queued", "running", "waiting"]))).returning();
    if (run && status === "done") {
      await tx.insert(messages).values([
        { agentId: run.agentId, conversationId: run.conversationId, role: "user", content: run.input },
        { agentId: run.agentId, conversationId: run.conversationId, role: "assistant", content: output ?? "" },
      ]);
    }
  });
  await bus.emit({ type: "run.finished", status, output, error });
}

/** Spend is read back from the event log, so it is right after any number of restarts. */
async function totals(runId: string) {
  const sum = (field: string) => sql<number>`coalesce(sum((${runEvents.event}->>${sql.raw(`'${field}'`)})::float8), 0)`.mapWith(Number);
  const [t] = await db.select({ usd: sum("usd"), tokensIn: sum("tokensIn"), tokensOut: sum("tokensOut") }).from(runEvents)
    .where(and(eq(runEvents.runId, runId), sql`${runEvents.event}->>'type' = 'model.finished'`));
  return t!;
}

/** Take ownership, or return undefined if another worker has it or there is nothing to do. */
async function claim(runId: string) {
  const [run] = await db.update(runs).set({ status: "running", leaseUntil: lease, epoch: sql`${runs.epoch} + 1` })
    .where(and(eq(runs.id, runId), inArray(runs.status, ["queued", "waiting"]))).returning();
  return run;
}

export async function executeRun(runId: string, shutdown: AbortSignal) {
  const run = await claim(runId);
  if (!run) return;
  const bus = new Emitter(runId);
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, shutdown]);
  let epoch = run.epoch;
  let lost = false;
  const mine = () => and(eq(runs.id, runId), eq(runs.status, "running"), eq(runs.epoch, epoch));
  const heartbeat = setInterval(async () => {
    try {
      const [row] = await db.update(runs).set({ leaseUntil: lease }).where(mine()).returning({ cancel: runs.cancelRequested });
      // No row: this process stalled past its lease and another worker owns the run now.
      if (!row) lost = true;
      if (!row || row.cancel) stop.abort(new Error("Cancelled"));
    } catch { /* database blip, the next beat retries well inside the lease */ }
  }, 1000);

  try {
    const ctx = { runId, agentId: run.agentId, conversationId: run.conversationId, signal, emit: bus.emit, spent: { usd: (await totals(runId)).usd } };
    const graph = compile(run.flow, ctx, saver);
    // Checkpoints are written before the next step starts, not alongside it.
    const config = { configurable: { thread_id: runId }, recursionLimit: run.flow.limits.maxSteps, signal, durability: "sync" as const };

    for (;;) {
      const before = await graph.getState(config);
      const paused = openInterrupts(before.tasks);
      let input: Parameters<typeof graph.invoke>[0];
      if (!before.createdAt) {
        await bus.emit({ type: "run.started", input: run.input });
        input = { input: run.input };
      } else if (paused.length) {
        const answers = await answered(runId, paused.map((p) => p.id!));
        if (!Object.keys(answers).length) {
          await db.update(runs).set({ status: "waiting", leaseUntil: null }).where(mine());
          // Announced after the row changes, so whoever hears it can read the run and see it waiting.
          const open = await openRequests(runId);
          if (open.length) await bus.emit({ type: "run.waiting", approvals: open });
          // An answer that landed while this worker still held the run found nobody to wake. Look once more.
          if (!Object.keys(await answered(runId, paused.map((p) => p.id!))).length) return;
          const again = await claim(runId);
          if (!again) return;
          epoch = again.epoch;
          continue;
        }
        await bus.emit({ type: "run.resumed", why: "approval" });
        input = new Command({ resume: answers }) as typeof input;
      } else {
        await bus.emit({ type: "run.resumed", why: "recovered" });
        input = null as unknown as typeof input;
      }

      await graph.invoke(input, config);
      const after = await graph.getState(config);
      const asks = openInterrupts(after.tasks).map((i) => ({ interruptId: i.id!, requests: (i.value as Pause).requests }));
      if (!asks.length) return await close(runId, bus, "done", after.values.result, null);
      await db.insert(approvals).values(asks.flatMap((a) => a.requests.map((request) => ({ runId, id: request.id, interruptId: a.interruptId, request })))).onConflictDoNothing();
    }
  } catch (error) {
    if (lost) return;
    if (shutdown.aborted) {
      // Hand the run back. Another worker resumes it from the last checkpoint.
      await db.update(runs).set({ status: "queued", leaseUntil: null }).where(mine());
      await wake(runId);
    } else if (stop.signal.aborted) await close(runId, bus, "cancelled", null, null);
    else if (error instanceof GraphRecursionError) await close(runId, bus, "failed", null, `Stopped after ${run.flow.limits.maxSteps} steps without reaching an output`);
    else {
      console.error(`run ${runId} failed`, error);
      await close(runId, bus, "failed", null, reason(error));
    }
  } finally {
    clearInterval(heartbeat);
  }
}

/** An answered step keeps listing its interrupt until its parallel siblings finish too. It has a result by then. */
const openInterrupts = (tasks: { interrupts?: { id?: string; value?: unknown }[]; result?: unknown }[]) =>
  tasks.filter((t) => t.result === undefined).flatMap((t) => t.interrupts ?? []);

const openRequests = async (runId: string): Promise<ApprovalRequest[]> =>
  (await db.select({ request: approvals.request }).from(approvals).where(and(eq(approvals.runId, runId), sql`${approvals.approve} is null`)).orderBy(approvals.createdAt)).map((r) => r.request);

/** Interrupts whose every question has an answer, in the shape LangGraph resumes with. */
async function answered(runId: string, interruptIds: string[]): Promise<Record<string, Decisions>> {
  const rows = await db.select().from(approvals).where(and(eq(approvals.runId, runId), inArray(approvals.interruptId, interruptIds)));
  const done: Record<string, Decisions> = {};
  for (const id of interruptIds) {
    const mine = rows.filter((r) => r.interruptId === id);
    if (mine.length && mine.every((r) => r.approve !== null)) done[id] = Object.fromEntries(mine.map((r) => [r.id, { approve: r.approve!, note: r.note }]));
  }
  return done;
}

/** Recover runs whose worker died, and runs whose wake-up was lost. */
export async function sweep() {
  const dead = await db.update(runs).set({ status: "queued", leaseUntil: null, crashes: sql`${runs.crashes} + 1` })
    .where(and(eq(runs.status, "running"), lt(runs.leaseUntil, sql`now()`))).returning({ id: runs.id, crashes: runs.crashes });
  for (const { id, crashes } of dead) {
    if (crashes >= MAX_CRASHES) await close(id, new Emitter(id), "failed", null, `The worker stopped ${MAX_CRASHES} times while running this`);
    else await wake(id);
  }
  if (await redis.llen(READY)) return; // busy, not lost
  const forgotten = await db.select({ id: runs.id }).from(runs).where(and(eq(runs.status, "queued"), lt(runs.createdAt, sql`now() - interval '5 seconds'`))).limit(100);
  for (const { id } of forgotten) await wake(id);
}
