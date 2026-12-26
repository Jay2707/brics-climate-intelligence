import { z } from "zod";

/* A flow is plain JSON: modules (nodes) and cables (edges). It is what the canvas edits,
   what a version freezes, and what the compiler turns into a LangGraph StateGraph. */

export const STRATEGIES = {
  priority: "Use the first healthy model, in patch order",
  cheapest: "Use the lowest-priced healthy model",
  fastest: "Use the model with the quickest recent first token",
  adaptive: "Match model size to how hard the request looks",
} as const;
export type Strategy = keyof typeof STRATEGIES;

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, "Use lowercase letters, digits, - and _");
const base = { id, label: z.string().min(1).max(60), position: z.object({ x: z.number(), y: z.number() }) };

const branch = z.object({
  id,
  label: z.string().min(1).max(40),
  test: z.enum(["contains", "lap", "else"]),
  /** contains: text to look for. lap: number of visits. Model routers read it as a description. */
  value: z.string().max(300).default(""),
});

export const nodeSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("input"), config: z.object({ sample: z.string().max(4000).default("") }) }),
  z.object({
    ...base,
    kind: z.literal("agent"),
    config: z.object({
      system: z.string().max(40_000).default(""),
      prompt: z.string().max(40_000).default("{{last}}"),
      strategy: z.enum(["priority", "cheapest", "fastest", "adaptive"]).default("priority"),
      maxTurns: z.number().int().min(1).max(30).default(8),
    }),
  }),
  z.object({
    ...base,
    kind: z.literal("router"),
    config: z.object({ mode: z.enum(["rules", "model"]).default("rules"), branches: z.array(branch).min(2).max(8) }),
  }),
  z.object({ ...base, kind: z.literal("approval"), config: z.object({ question: z.string().max(2000).default("Continue with this?") }) }),
  z.object({ ...base, kind: z.literal("output"), config: z.object({ template: z.string().max(20_000).default("{{last}}") }) }),
  z.object({ ...base, kind: z.literal("model"), config: z.object({ model: z.string().max(120) }) }),
  z.object({
    ...base,
    kind: z.literal("tools"),
    config: z.object({
      /** "builtin" or an MCP server id. */
      source: z.string().max(60),
      tools: z.array(z.object({ name: z.string().max(128), policy: z.enum(["auto", "ask"]) })).max(64),
    }),
  }),
  z.object({
    ...base,
    kind: z.literal("memory"),
    config: z.object({
      window: z.number().int().min(0).max(100).default(20),
      recall: z.number().int().min(0).max(20).default(4),
      write: z.boolean().default(true),
      scope: z.enum(["conversation", "agent"]).default("conversation"),
    }),
  }),
]);

export const edgeSchema = z.object({ id: z.string().max(200), source: id, sourcePort: z.string().max(40), target: id, targetPort: z.string().max(40) });

export const flowSchema = z.object({
  nodes: z.array(nodeSchema).max(80),
  edges: z.array(edgeSchema).max(200),
  limits: z.object({ maxSteps: z.number().int().min(5).max(200), maxUsd: z.number().min(0.001).max(100) }).default({ maxSteps: 50, maxUsd: 0.5 }),
});

export type Flow = z.infer<typeof flowSchema>;
export type FlowNode = Flow["nodes"][number];
export type FlowEdge = Flow["edges"][number];
export type Kind = FlowNode["kind"];
export type NodeOf<K extends Kind> = Extract<FlowNode, { kind: K }>;
export type Branch = NodeOf<"router">["config"]["branches"][number];

export type Signal = "flow" | "model" | "tools" | "memory";
export type Port = { id: string; signal: Signal; label: string };

const flowIn: Port = { id: "in", signal: "flow", label: "In" };
const flowOut: Port = { id: "out", signal: "flow", label: "Out" };
const jack = (signal: "model" | "tools" | "memory", label: string): Port => ({ id: signal, signal, label });

export function portsOf(n: FlowNode): { in: Port[]; out: Port[] } {
  switch (n.kind) {
    case "input": return { in: [], out: [flowOut] };
    case "agent": return { in: [flowIn, jack("model", "Model"), jack("tools", "Tools"), jack("memory", "Memory")], out: [flowOut] };
    case "router": return { in: n.config.mode === "model" ? [flowIn, jack("model", "Model")] : [flowIn], out: n.config.branches.map((b) => ({ id: b.id, signal: "flow", label: b.label })) };
    case "approval": return { in: [flowIn], out: [{ id: "approved", signal: "flow", label: "Approved" }, { id: "rejected", signal: "flow", label: "Rejected" }] };
    case "output": return { in: [flowIn], out: [] };
    case "model": return { in: [], out: [jack("model", "Model")] };
    case "tools": return { in: [], out: [jack("tools", "Tools")] };
    case "memory": return { in: [], out: [jack("memory", "Memory")] };
  }
}

export const isStep = (n: { kind: Kind }) => n.kind !== "model" && n.kind !== "tools" && n.kind !== "memory";

/** Can this cable be plugged in? Same signal at both ends, out to in, not onto itself, not twice. */
export function canPatch(flow: Pick<Flow, "nodes" | "edges">, e: Omit<FlowEdge, "id">): boolean {
  const source = flow.nodes.find((n) => n.id === e.source);
  const target = flow.nodes.find((n) => n.id === e.target);
  if (!source || !target || source === target) return false;
  const out = portsOf(source).out.find((p) => p.id === e.sourcePort);
  const into = portsOf(target).in.find((p) => p.id === e.targetPort);
  if (!out || !into || out.signal !== into.signal) return false;
  if (into.signal === "memory" && flow.edges.some((x) => x.target === e.target && x.targetPort === "memory" && x.source !== e.source)) return false;
  return !flow.edges.some((x) => x.source === e.source && x.sourcePort === e.sourcePort && x.target === e.target && x.targetPort === e.targetPort);
}

export const edgeId = (e: Omit<FlowEdge, "id">) => `${e.source}.${e.sourcePort}>${e.target}.${e.targetPort}`;

/** Modules patched into a node's resource jack, in the order they were plugged in. */
export function patchedInto<K extends "model" | "tools" | "memory">(flow: Flow, nodeId: string, kind: K): NodeOf<K>[] {
  return flow.edges
    .filter((e) => e.target === nodeId && e.targetPort === kind)
    .map((e) => flow.nodes.find((n) => n.id === e.source))
    .filter((n): n is NodeOf<K> => n?.kind === kind);
}

/** Cables that carry the run from step to step, as opposed to models, tools and memory. */
export const flowEdges = (flow: Flow) => {
  const steps = new Set(flow.nodes.filter(isStep).map((n) => n.id));
  return flow.edges.filter((e) => steps.has(e.source) && steps.has(e.target));
};
