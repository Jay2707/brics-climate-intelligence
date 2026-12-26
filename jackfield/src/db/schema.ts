import type { ApprovalRequest, RunEvent } from "@/core/events";
import type { Flow } from "@/core/flow";
import { sql, type SQL } from "drizzle-orm";
import { bigserial, boolean, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time("created_at").notNull().defaultNow();
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const agents = pgTable("agents", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  draft: jsonb("draft").$type<Flow>().notNull(),
  /** Bumped on every save; a stale save is refused instead of overwriting newer work. */
  rev: integer("rev").notNull().default(1),
  liveVersion: integer("live_version"),
  publicChat: boolean("public_chat").notNull().default(false),
  apiKeyHash: text("api_key_hash"),
  apiKeyHint: text("api_key_hint"),
  createdAt: created(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const versions = pgTable("versions", {
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  flow: jsonb("flow").$type<Flow>().notNull(),
  note: text("note").notNull().default(""),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.agentId, t.number] })]);

export const runs = pgTable("runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  version: integer("version"),
  /** Snapshot, so an edit during a run cannot change what the run does. */
  flow: jsonb("flow").$type<Flow>().notNull(),
  input: text("input").notNull(),
  conversationId: text("conversation_id").notNull(),
  source: text("source").$type<"studio" | "api" | "chat" | "mcp">().notNull(),
  status: text("status").$type<"queued" | "running" | "waiting" | "done" | "failed" | "cancelled">().notNull().default("queued"),
  output: text("output"),
  error: text("error"),
  usd: doublePrecision("usd").notNull().default(0),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  /** Renewed every second by the worker that owns the run. Expired means the worker died. */
  leaseUntil: time("lease_until"),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  /** Goes up each time a worker takes the run. A worker holding an old number has lost it. */
  epoch: integer("epoch").notNull().default(0),
  /** Times a worker died holding this run. Caps a run that keeps killing workers. */
  crashes: integer("crashes").notNull().default(0),
  createdAt: created(),
  finishedAt: time("finished_at"),
}, (t) => [index("runs_agent_idx").on(t.agentId, t.createdAt.desc()), index("runs_created_idx").on(t.createdAt.desc())]);

export const runEvents = pgTable("run_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  event: jsonb("event").$type<RunEvent>().notNull(),
}, (t) => [index("run_events_run_idx").on(t.runId, t.id)]);

export const approvals = pgTable("approvals", {
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  id: text("id").notNull(),
  /** LangGraph interrupt this answer belongs to. One interrupt can hold several tool calls. */
  interruptId: text("interrupt_id").notNull(),
  request: jsonb("request").$type<ApprovalRequest>().notNull(),
  approve: boolean("approve"),
  note: text("note").notNull().default(""),
  createdAt: created(),
  decidedAt: time("decided_at"),
}, (t) => [primaryKey({ columns: [t.runId, t.id] })]);

/** Journal of tool calls. Written before and after execution, so a resumed run replays
 *  finished calls and never repeats a side effect it cannot account for. */
export const toolCalls = pgTable("tool_calls", {
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  callId: text("call_id").notNull(),
  tool: text("tool").notNull(),
  status: text("status").$type<"started" | "ok" | "error">().notNull(),
  result: text("result"),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.runId, t.callId] })]);

export const messages = pgTable("messages", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  conversationId: text("conversation_id").notNull(),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  createdAt: created(),
}, (t) => [index("messages_conversation_idx").on(t.agentId, t.conversationId, t.id)]);

export const memories = pgTable("memories", {
  id: uuid("id").primaryKey().defaultRandom(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  /** Null means every conversation with this agent can recall it. */
  conversationId: text("conversation_id"),
  content: text("content").notNull(),
  importance: real("importance").notNull().default(0.5),
  pinned: boolean("pinned").notNull().default(false),
  uses: integer("uses").notNull().default(0),
  createdAt: created(),
  search: tsvector("search").notNull().generatedAlwaysAs((): SQL => sql`to_tsvector('english', ${memories.content})`),
}, (t) => [
  index("memories_search_idx").using("gin", t.search),
  uniqueIndex("memories_unique_idx").on(t.agentId, sql`coalesce(${t.conversationId}, '')`, sql`md5(lower(${t.content}))`),
]);

/** Servers added in the studio. HTTP only: a stdio server is a process on this machine, so
 *  those can only come from mcp.json, which the operator controls. */
export const mcpServers = pgTable("mcp_servers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  /** Name of an environment variable holding a bearer token. Must start with MCP_. */
  authEnv: text("auth_env"),
  createdAt: created(),
});

export type TakeResult = { model: string; text: string; error: string | null; ms: number; firstTokenMs: number; tokensIn: number; tokensOut: number; usd: number };
export const takes = pgTable("takes", {
  id: uuid("id").primaryKey().defaultRandom(),
  system: text("system").notNull(),
  prompt: text("prompt").notNull(),
  vars: jsonb("vars").$type<Record<string, string>>().notNull(),
  results: jsonb("results").$type<TakeResult[]>().notNull(),
  createdAt: created(),
});
