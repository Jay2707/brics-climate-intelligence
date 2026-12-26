import { STARTERS } from "@/core/starters";
import { setupCheckpoints } from "@/engine/run";
import { count } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { agents, db, pool } from ".";
import { redis } from "./redis";

await migrate(db, { migrationsFolder: "drizzle" });
await setupCheckpoints();
const [{ n }] = (await db.select({ n: count() }).from(agents)) as [{ n: number }];
if (!n) {
  await db.insert(agents).values(STARTERS.map((s) => ({ slug: s.id, name: s.name, description: s.description, draft: s.flow })));
  console.log(`Added ${STARTERS.length} starter agents`);
}
console.log("Database is up to date");
redis.disconnect();
await pool.end();
