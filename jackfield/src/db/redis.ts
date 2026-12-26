import { env } from "@/env";
import { Redis } from "ioredis";

const store = globalThis as unknown as { jackfieldRedis?: Redis };
/** Shared connection for quick commands. Blocking reads must use `redis.duplicate()`. */
export const redis = (store.jackfieldRedis ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: null }));
