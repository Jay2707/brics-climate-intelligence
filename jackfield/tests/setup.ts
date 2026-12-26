import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Redis } from "ioredis";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import pg from "pg";

/** Start from an empty test database. Refuses any database whose name does not end in _test. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://jackfield:jackfield@localhost:5432/jackfield_test";
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("Refusing to wipe a database whose name does not end in _test");
  const pool = new pg.Pool({ connectionString: url });
  await pool.query("drop schema public cascade; create schema public; drop schema if exists drizzle cascade");
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await new PostgresSaver(pool).setup();
  await pool.end();
  const redis = new Redis(process.env.TEST_REDIS_URL ?? "redis://localhost:6379/9");
  await redis.flushdb();
  redis.disconnect();
}
