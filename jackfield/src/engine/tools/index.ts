import type { NodeOf } from "@/core/flow";
import { serverTools } from "../mcp";
import { BUILTIN } from "./builtin";

export type JsonSchema = { type?: string; properties?: Record<string, unknown>; required?: string[]; [key: string]: unknown };
export type Tool = {
  name: string;
  description: string;
  schema: JsonSchema;
  source: string;
  /** No side effects. Safe to repeat after a crash, and needs no approval by default. */
  readOnly: boolean;
  run: (args: Record<string, unknown>, signal: AbortSignal) => Promise<string>;
};
export type Policy = "auto" | "ask";
export type Toolbox = { tools: Tool[]; policy: Map<string, Policy> };

export const toolsFrom = (source: string): Promise<Tool[]> => (source === "builtin" ? Promise.resolve(BUILTIN) : serverTools(source));

export async function openToolbox(modules: NodeOf<"tools">[], extra: Tool[]): Promise<Toolbox> {
  const tools = [...extra];
  const policy = new Map<string, Policy>(extra.map((t) => [t.name, "auto"]));
  for (const { config, label } of modules) {
    const available = await toolsFrom(config.source);
    for (const chosen of config.tools) {
      const tool = available.find((t) => t.name === chosen.name);
      if (!tool) throw new Error(`${label}: "${config.source}" no longer offers a tool named "${chosen.name}"`);
      tools.push(tool);
      policy.set(tool.name, chosen.policy);
    }
  }
  return { tools, policy };
}
