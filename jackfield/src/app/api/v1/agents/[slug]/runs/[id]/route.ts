import { authorized, runById, runSummary } from "@/server/agents";
import { HttpError, route, uuid } from "@/server/http";

export const GET = route(async (req, p) => {
  const { agent } = await authorized(req, p.slug);
  const run = await runById(uuid(p.id));
  if (run.agentId !== agent.id) throw new HttpError(404, "Run not found");
  return runSummary(run);
});
