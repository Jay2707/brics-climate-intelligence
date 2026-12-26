import { storedEvents } from "@/engine/bus";
import { runById } from "@/server/agents";
import { studio, uuid } from "@/server/http";

export const GET = studio(async (_, p) => {
  const id = uuid(p.id);
  return { run: await runById(id), events: await storedEvents(id) };
});
