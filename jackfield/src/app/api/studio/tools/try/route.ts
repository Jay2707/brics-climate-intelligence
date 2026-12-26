import { reason } from "@/engine/call-model";
import { toolsFrom } from "@/engine/tools";
import { body, HttpError, studio } from "@/server/http";
import { z } from "zod";

/** Call one tool by hand from the Tools page. */
export const POST = studio(async (req) => {
  const { source, tool, args } = await body(req, z.object({ source: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()) }));
  const found = (await toolsFrom(source)).find((t) => t.name === tool);
  if (!found) throw new HttpError(404, "Tool not found");
  const start = performance.now();
  try { return { ok: true, result: (await found.run(args, AbortSignal.timeout(30_000))).slice(0, 16_000), ms: Math.round(performance.now() - start) }; }
  catch (e) { return { ok: false, result: reason(e), ms: Math.round(performance.now() - start) }; }
});
