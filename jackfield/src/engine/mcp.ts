import { db, mcpServers } from "@/db";
import { env } from "@/env";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { guardedFetch } from "./net";
import type { JsonSchema, Tool } from "./tools";

/* MCP client. Servers come from two places with different trust:
   - mcp.json, written by the operator, same format as Claude Desktop. May start local processes.
   - the studio, HTTP only, sent through the private-network guard. */

const configSchema = z.object({
  mcpServers: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/), z.union([
    z.object({ name: z.string().optional(), command: z.string(), args: z.array(z.string()).default([]), env: z.record(z.string(), z.string()).optional() }),
    z.object({ name: z.string().optional(), url: z.url(), headers: z.record(z.string(), z.string()).optional() }),
  ])),
});

export type Server = { id: string; name: string; origin: "file" | "studio"; transport: "stdio" | "http"; target: string };
type Definition = Server & { open: () => StdioClientTransport | StreamableHTTPClientTransport };

async function definitions(): Promise<Definition[]> {
  const raw = await readFile(env.MCP_CONFIG, "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return '{"mcpServers":{}}'; throw e; });
  const file = configSchema.parse(JSON.parse(raw));
  const fromFile = Object.entries(file.mcpServers).map(([id, s]): Definition => "command" in s
    ? { id, name: s.name ?? id, origin: "file", transport: "stdio", target: [s.command, ...s.args].join(" "), open: () => new StdioClientTransport({ command: s.command, args: s.args, env: s.env && { ...inherited(), ...s.env }, stderr: "inherit" }) }
    : { id, name: s.name ?? id, origin: "file", transport: "http", target: s.url, open: () => new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: s.headers } }) });
  const fromStudio = (await db.select().from(mcpServers)).map((s): Definition => ({
    id: s.id, name: s.name, origin: "studio", transport: "http", target: s.url,
    open: () => new StreamableHTTPClientTransport(new URL(s.url), {
      fetch: guardedFetch,
      requestInit: s.authEnv ? { headers: { authorization: `Bearer ${process.env[s.authEnv] ?? ""}` } } : undefined,
    }),
  }));
  return [...fromFile, ...fromStudio];
}
/** The SDK drops the environment by default so provider keys do not reach child processes. Keep it that way. */
const inherited = () => Object.fromEntries(["PATH", "HOME", "USER", "SHELL", "TERM"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));

export const listServers = async (): Promise<Server[]> => (await definitions()).map(({ open: _, ...s }) => s);

type Connection = { client: Client; tools: Tool[]; readAt: number };
const connections = new Map<string, Promise<Connection>>();
const FRESH_MS = 60_000;

async function connect(id: string): Promise<Connection> {
  const definition = (await definitions()).find((d) => d.id === id);
  if (!definition) throw new Error(`MCP server "${id}" is not configured`);
  const client = new Client({ name: "jackfield", version: "0.1.0" });
  client.onclose = () => connections.delete(id);
  await client.connect(definition.open(), { timeout: 15_000 });
  return { client, tools: await readTools(client, id), readAt: Date.now() };
}

async function readTools(client: Client, id: string): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools({ cursor });
    for (const t of page.tools) {
      tools.push({
        name: t.name, description: t.description ?? t.title ?? t.name, schema: t.inputSchema as JsonSchema, source: id,
        readOnly: t.annotations?.readOnlyHint === true,
        run: async (args, signal) => {
          const live = await open(id);
          const result = await live.client.callTool({ name: t.name, arguments: args }, undefined, { signal });
          const text = (result.content as { type: string; text?: string }[]).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") || JSON.stringify(result.structuredContent ?? null);
          if (result.isError) throw new Error(text);
          return text;
        },
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

function open(id: string): Promise<Connection> {
  let live = connections.get(id);
  if (!live) {
    live = connect(id);
    connections.set(id, live);
    live.catch(() => connections.delete(id));
  }
  return live;
}

export async function serverTools(id: string): Promise<Tool[]> {
  const live = await open(id);
  if (Date.now() - live.readAt > FRESH_MS) {
    live.tools = await readTools(live.client, id);
    live.readAt = Date.now();
  }
  return live.tools;
}

/** Drop a connection, e.g. after its server was edited or removed. */
export async function disconnect(id: string) {
  const live = connections.get(id);
  connections.delete(id);
  await live?.then((c) => c.client.close()).catch(() => {});
}
