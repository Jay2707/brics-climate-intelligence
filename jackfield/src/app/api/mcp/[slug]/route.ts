import { authorized, settle, startLive } from "@/server/agents";
import { route } from "@/server/http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

/* Every deployed agent is also an MCP server with one tool, so it can be plugged into Claude
   Desktop, an editor, or another Jackfield agent. */
export const POST = route(async (req, p) => {
  const live = await authorized(req, p.slug);
  const server = new McpServer({ name: `jackfield-${live.agent.slug}`, version: String(live.agent.liveVersion) });
  server.registerTool(live.agent.slug.replaceAll("-", "_"), {
    title: live.agent.name,
    description: live.agent.description || `Ask ${live.agent.name}`,
    inputSchema: { message: z.string().min(1).max(20_000).describe("What to ask"), conversation_id: z.string().max(100).optional().describe("Reuse to continue a conversation") },
  }, async ({ message, conversation_id }) => {
    const run = await settle((await startLive(live, message, "mcp", conversation_id)).id, 120_000, req.signal);
    const text = run.status === "done" ? run.output ?? ""
      : run.status === "waiting" ? "This request is waiting for a person to approve a step in the Jackfield studio."
      : run.status === "failed" ? `The agent failed: ${run.error}` : `The run is ${run.status}. Its id is ${run.id}.`;
    return { content: [{ type: "text", text }], isError: run.status === "failed" };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
});
const none = () => new Response(null, { status: 405, headers: { allow: "POST" } });
export { none as DELETE, none as GET };
