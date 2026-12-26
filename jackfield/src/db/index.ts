import { env } from "@/env";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

// next dev reloads modules; keep one pool per process.
const store = globalThis as unknown as { jackfieldPool?: pg.Pool };
export const pool = (store.jackfieldPool ??= new pg.Pool({ connectionString: env.DATABASE_URL, max: 20 }));
export const db: NodePgDatabase<typeof schema> = drizzle(pool, { schema });
export * from "./schema";
