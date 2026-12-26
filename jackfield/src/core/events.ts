import type { Ranked } from "./routing";

/* Every run is an append-only list of these events. The live canvas, the trace panel, run
   history and the replay scrubber all fold the same list with the same reducer. */

export type ToolStage = { name: "validate" | "approve" | "journal" | "limit" | "execute" | "clip"; ms: number; note?: string };
export type MemoryHit = { id: string; content: string; score: number; parts: { match: number; importance: number; recency: number; pinned: boolean } };
/** How much each part adds to a memory's score. */
export const RECALL_WEIGHTS = { match: 0.6, importance: 0.25, recency: 0.15 };
export type RunStatus = "queued" | "running" | "waiting" | "done" | "failed" | "cancelled";
export type ApprovalRequest = { id: string; node: string; kind: "tool" | "gate"; title: string; detail: string; args?: Record<string, unknown> };

export type RunEvent = { at: number } & (
  | { type: "run.started"; input: string }
  | { type: "run.resumed"; why: "approval" | "recovered" }
  | { type: "run.waiting"; approvals: ApprovalRequest[] }
  | { type: "run.finished"; status: "done" | "failed" | "cancelled"; output: string | null; error: string | null }
  | { type: "node.started"; node: string }
  | { type: "node.finished"; node: string; text: string; cables: string[]; note?: string }
  | { type: "model.routed"; node: string; call: string; strategy: string; difficulty: number; ranking: Ranked[] }
  | { type: "model.started"; node: string; call: string; model: string }
  | { type: "token"; node: string; call: string; text: string }
  | { type: "model.failed"; node: string; call: string; model: string; error: string; next: string | null }
  | { type: "model.finished"; node: string; call: string; model: string; text: string; tokensIn: number; tokensOut: number; usd: number; ms: number; firstTokenMs: number }
  | { type: "tool.started"; node: string; call: string; tool: string; source: string; args: unknown }
  | { type: "tool.finished"; node: string; call: string; ok: boolean; result: string; stages: ToolStage[] }
  | { type: "memory.recalled"; node: string; query: string; hits: MemoryHit[] }
  | { type: "approval.decided"; id: string; approve: boolean; note: string }
);
type WithoutTime<T> = T extends unknown ? Omit<T, "at"> : never;
export type NewRunEvent = WithoutTime<RunEvent>;

export type Step = {
  key: string;
  node: string;
  kind: "model" | "tool" | "memory" | "gate";
  title: string;
  status: "running" | "done" | "failed";
  start: number;
  end: number | null;
  detail: Extract<RunEvent, { type: "model.routed" | "model.finished" | "model.failed" | "tool.started" | "tool.finished" | "memory.recalled" | "node.finished" }>[];
};
export type NodeView = { status: "running" | "waiting" | "done" | "failed"; laps: number; text: string; model?: string; usd: number };
export type RunView = {
  status: RunStatus;
  input: string;
  output: string | null;
  error: string | null;
  nodes: Record<string, NodeView>;
  /** Cables that have carried the run, with how often. */
  cables: Record<string, number>;
  steps: Step[];
  approvals: ApprovalRequest[];
  tokensIn: number;
  tokensOut: number;
  usd: number;
  start: number | null;
  end: number | null;
};

export const emptyRun = (): RunView => ({
  status: "queued", input: "", output: null, error: null, nodes: {}, cables: {}, steps: [], approvals: [],
  tokensIn: 0, tokensOut: 0, usd: 0, start: null, end: null,
});

export function reduceRun(run: RunView, e: RunEvent): RunView {
  const node = (id: string, patch: Partial<NodeView>): RunView["nodes"] => ({
    ...run.nodes,
    [id]: { ...(run.nodes[id] ?? { status: "running", laps: 0, text: "", usd: 0 }), ...patch },
  });
  const step = (key: string, patch: Partial<Step>, detail?: Step["detail"][number]) =>
    run.steps.map((s) => (s.key === key ? { ...s, ...patch, detail: detail ? [...s.detail, detail] : s.detail } : s));
  const open = (key: string, n: string, kind: Step["kind"], title: string, detail: Step["detail"], done = false): Step[] =>
    // A step re-entered after a pause or crash replaces its first attempt.
    [...run.steps.filter((s) => s.key !== key), { key, node: n, kind, title, status: done ? "done" : "running", start: e.at, end: done ? e.at : null, detail }];

  switch (e.type) {
    case "run.started": return { ...run, status: "running", input: e.input, start: e.at };
    case "run.resumed": return {
      ...run, status: "running", approvals: [],
      // A step whose question was answered is at work again. One still being asked keeps waiting.
      nodes: Object.fromEntries(Object.entries(run.nodes).map(([k, n]) => [k, n.status === "waiting" && !run.approvals.some((a) => a.node === k) ? { ...n, status: "running" as const } : n])),
    };
    case "run.waiting": {
      let nodes = run.nodes;
      for (const a of e.approvals) nodes = { ...nodes, [a.node]: { ...(nodes[a.node] ?? { laps: 1, text: "", usd: 0 }), status: "waiting" } };
      return { ...run, status: "waiting", approvals: e.approvals, nodes };
    }
    case "approval.decided": return { ...run, approvals: run.approvals.filter((a) => a.id !== e.id) };
    case "run.finished": {
      const stopped = e.status === "done" ? "done" : "failed";
      return {
        ...run, status: e.status, output: e.output, error: e.error, approvals: [], end: e.at,
        nodes: Object.fromEntries(Object.entries(run.nodes).map(([k, n]) => [k, n.status === "running" || n.status === "waiting" ? { ...n, status: stopped } : n])),
        steps: run.steps.map((s) => (s.end === null ? { ...s, end: e.at, status: stopped } : s)),
      };
    }
    case "node.started": {
      const seen = run.nodes[e.node];
      const again = seen?.status === "waiting" || seen?.status === "running";
      return { ...run, nodes: node(e.node, { status: "running", laps: (seen?.laps ?? 0) + (again ? 0 : 1), text: "" }) };
    }
    case "node.finished": {
      const cables = { ...run.cables };
      for (const c of e.cables) cables[c] = (cables[c] ?? 0) + 1;
      return { ...run, cables, nodes: node(e.node, { status: "done", text: e.text }), steps: e.note ? open(`${e.node}@${e.at}`, e.node, "gate", e.note, [e], true) : run.steps };
    }
    case "model.routed": return { ...run, steps: open(e.call, e.node, "model", "Choosing a model", [e]) };
    case "model.started": return { ...run, nodes: node(e.node, { model: e.model, text: "" }), steps: step(e.call, { title: e.model }) };
    case "token": return { ...run, nodes: node(e.node, { text: (run.nodes[e.node]?.text ?? "") + e.text }) };
    case "model.failed": return { ...run, nodes: node(e.node, { text: "" }), steps: step(e.call, e.next ? {} : { status: "failed", end: e.at }, e) };
    case "model.finished":
      return {
        ...run, tokensIn: run.tokensIn + e.tokensIn, tokensOut: run.tokensOut + e.tokensOut, usd: run.usd + e.usd,
        nodes: node(e.node, { usd: (run.nodes[e.node]?.usd ?? 0) + e.usd, text: e.text }),
        steps: step(e.call, { status: "done", end: e.at }, e),
      };
    case "tool.started": return { ...run, steps: open(e.call, e.node, "tool", e.tool, [e]) };
    case "tool.finished": return { ...run, steps: step(e.call, { status: e.ok ? "done" : "failed", end: e.at }, e) };
    case "memory.recalled": return { ...run, steps: open(`${e.node}.memory@${e.at}`, e.node, "memory", `Recalled ${e.hits.length}`, [e], true) };
  }
}

export const foldRun = (events: RunEvent[]) => events.reduce(reduceRun, emptyRun());
