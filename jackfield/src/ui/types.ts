import type { Tool } from "@/engine/tools";
import type { Server } from "@/engine/mcp";

/** What GET /api/studio/tools returns, per source. */
export type StudioTool = Omit<Server, "transport"> & { transport: Server["transport"] | "builtin"; tools: Omit<Tool, "run">[]; error: string | null };
