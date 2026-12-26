import type { Flow, FlowNode, Kind, NodeOf } from "@/core/flow";

const CONFIG: { [K in Kind]: () => NodeOf<K>["config"] } = {
  input: () => ({ sample: "" }),
  agent: () => ({ system: "", prompt: "{{last}}", strategy: "priority", maxTurns: 8 }),
  router: () => ({ mode: "rules", branches: [{ id: "match", label: "Match", test: "contains", value: "yes" }, { id: "otherwise", label: "Otherwise", test: "else", value: "" }] }),
  approval: () => ({ question: "Continue with this?" }),
  output: () => ({ template: "{{last}}" }),
  model: () => ({ model: "sim/dry-run" }),
  tools: () => ({ source: "builtin", tools: [] }),
  memory: () => ({ window: 20, recall: 4, write: true, scope: "conversation" }),
};
const LABEL: Record<Kind, string> = { input: "Input", agent: "Agent", router: "Router", approval: "Approval", output: "Output", model: "Model", tools: "Tools", memory: "Memory" };

export function newNode(flow: Flow, kind: Kind, position: { x: number; y: number }): FlowNode {
  let n = 1;
  while (flow.nodes.some((x) => x.id === (n === 1 ? kind : `${kind}-${n}`))) n++;
  const at = { x: Math.round(position.x), y: Math.round(position.y) };
  return { id: n === 1 ? kind : `${kind}-${n}`, kind, label: n === 1 ? LABEL[kind] : `${LABEL[kind]} ${n}`, position: at, config: CONFIG[kind]() } as FlowNode;
}
