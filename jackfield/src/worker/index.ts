import { pool } from "@/db";
import { redis } from "@/db/redis";
import { env } from "@/env";
import { executeRun, READY, setupCheckpoints, sweep } from "@/engine/run";

/* Pulls runs from Redis and executes them. Run as many of these as you like. */

const shutdown = new AbortController();
const active = new Set<Promise<void>>();
const inbox = redis.duplicate();

for (const s of ["SIGTERM", "SIGINT"] as const) {
  process.once(s, () => {
    console.log(`worker: ${s}, handing back ${active.size} run(s)`);
    shutdown.abort(new Error("Worker is shutting down"));
    inbox.disconnect();
  });
}

await setupCheckpoints();
const sweeper = setInterval(() => void sweep().catch((e) => console.error("sweep failed", e)), 5000);
console.log(`worker: ready, ${env.WORKER_CONCURRENCY} runs at a time`);

while (!shutdown.signal.aborted) {
  if (active.size >= env.WORKER_CONCURRENCY) await Promise.race(active);
  const item = await inbox.brpop(READY, 5).catch(() => null);
  if (!item) continue;
  const job: Promise<void> = executeRun(item[1], shutdown.signal)
    .catch((e) => console.error(`run ${item[1]} could not be processed`, e)) // the lease expires and the sweeper retries it
    .finally(() => active.delete(job));
  active.add(job);
}

clearInterval(sweeper);
await Promise.allSettled(active);
redis.disconnect();
await pool.end();
