import { db, mcpServers } from "@/db";
import { disconnect, listServers } from "@/engine/mcp";
import { reason } from "@/engine/call-model";
import { toolsFrom, type Tool } from "@/engine/tools";
import { body, HttpError, studio } from "@/server/http";
import { eq } from "drizzle-orm";
import { z } from "zod";

const describe = ({ run: _, ...t }: Tool) => t;

export const GET = studio(async () => {
  const sources = [{ id: "builtin", name: "Built in", origin: "file" as const, transport: "builtin" as const, target: "" }, ...(await listServers())];
  // One server that is down must not hide the others.
  return Promise.all(sources.map(async (s) => {
    try { return { ...s, tools: (await toolsFrom(s.id)).map(describe), error: null }; }
    catch (e) { return { ...s, tools: [], error: reason(e) }; }
  }));
});

export const POST = studio(async (req) => {
  const server = await body(req, z.object({
    name: z.string().trim().min(1).max(60),
    url: z.url({ protocol: /^https?$/ }),
    // Only MCP_ variables, or someone could add a server that asks for ANTHROPIC_API_KEY.
    authEnv: z.string().regex(/^MCP_[A-Z0-9_]+$/, "Use a variable whose name starts with MCP_").nullable().default(null),
  }));
  const id = server.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 40);
  if (!id || id === "builtin" || (await listServers()).some((s) => s.id === id)) throw new HttpError(409, "Pick a different name for this server");
  await db.insert(mcpServers).values({ id, ...server });
  try { return { id, tools: (await toolsFrom(id)).length }; }
  catch (e) {
    await db.delete(mcpServers).where(eq(mcpServers.id, id));
    throw new HttpError(422, `Could not connect. ${reason(e)}`);
  }
});

export const DELETE = studio(async (req) => {
  const { id } = await body(req, z.object({ id: z.string() }));
  await db.delete(mcpServers).where(eq(mcpServers.id, id));
  await disconnect(id);
});
