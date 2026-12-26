import type { NewRunEvent, RunEvent } from "@/core/events";
import { db, runEvents, runs } from "@/db";
import { redis } from "@/db/redis";
import { asc, eq } from "drizzle-orm";

/* Events go to Postgres for keeps and to a Redis stream for live readers. Tokens only go to
   Redis: the finished text is in model.finished, so storing each token would be waste. */

const key = (runId: string) => `run:${runId}:events`;
const DAY = 86_400;

export class Emitter {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private runId: string) {}

  /** Queued so parallel branches cannot interleave a write. Await it when the event must be durable. */
  emit = (e: NewRunEvent): Promise<unknown> => {
    const event = { ...e, at: Date.now() } as RunEvent;
    this.tail = this.tail.then(async () => {
      if (event.type !== "token") await db.insert(runEvents).values({ runId: this.runId, event });
      await redis.multi().xadd(key(this.runId), "MAXLEN", "~", 20_000, "*", "e", JSON.stringify(event)).expire(key(this.runId), DAY).exec();
    });
    this.tail.catch(() => {}); // surfaces at the next await
    return this.tail;
  };
}

export const storedEvents = async (runId: string): Promise<RunEvent[]> =>
  (await db.select({ event: runEvents.event }).from(runEvents).where(eq(runEvents.runId, runId)).orderBy(asc(runEvents.id))).map((r) => r.event);

/** Follow a run from a position. Yields null as a heartbeat. Ends after run.finished. */
export async function* follow(runId: string, after: string, signal: AbortSignal): AsyncGenerator<{ id: string; event: RunEvent } | null> {
  if (!(await redis.exists(key(runId)))) {
    const old = await storedEvents(runId);
    for (const event of old) yield { id: "0", event };
    if (old.at(-1)?.type === "run.finished") return;
  }
  // shortcut: one Redis connection per viewer, share a fan-out reader past a few hundred live viewers
  const reader = redis.duplicate();
  signal.addEventListener("abort", () => reader.disconnect(), { once: true });
  try {
    let from = after;
    while (!signal.aborted) {
      const batch = await reader.xread("COUNT", 200, "BLOCK", 10_000, "STREAMS", key(runId), from);
      if (!batch) {
        const [run] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, runId));
        if (!run || run.status === "done" || run.status === "failed" || run.status === "cancelled") return;
        yield null;
        continue;
      }
      for (const [id, fields] of batch[0]![1]) {
        from = id;
        const event = JSON.parse(fields[1]!) as RunEvent;
        yield { id, event };
        if (event.type === "run.finished") return;
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    reader.disconnect();
  }
}
