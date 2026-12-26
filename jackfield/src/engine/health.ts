import type { Health } from "@/core/routing";
import { redis } from "@/db/redis";

/* Circuit breaker and latency, shared by every worker through Redis. After TRIP failures in a
   row a model is skipped for COOL_MS. The next call after that is a probe: one more failure
   reopens the circuit at once, one success closes it. */

const TRIP = 3;
const COOL_MS = 30_000;
const key = (model: string) => `health:${model}`;

export async function readHealth(models: string[]): Promise<Map<string, Health>> {
  const rows = await Promise.all(models.map((m) => redis.hgetall(key(m))));
  return new Map(models.map((m, i) => {
    const h = rows[i]!;
    return [m, { state: Number(h.openUntil ?? 0) > Date.now() ? "open" : "closed", fails: Number(h.fails ?? 0), firstTokenMs: h.firstTokenMs ? Number(h.firstTokenMs) : null }];
  }));
}

export async function recordSuccess(model: string, firstTokenMs: number) {
  const before = Number((await redis.hget(key(model), "firstTokenMs")) ?? firstTokenMs);
  await redis.multi()
    .hset(key(model), { fails: 0, openUntil: 0, firstTokenMs: 0.7 * before + 0.3 * firstTokenMs })
    .expire(key(model), 3600).exec();
}

export async function recordFailure(model: string) {
  const fails = await redis.hincrby(key(model), "fails", 1);
  if (fails >= TRIP) await redis.hset(key(model), "openUntil", Date.now() + COOL_MS);
  await redis.expire(key(model), 3600);
}
