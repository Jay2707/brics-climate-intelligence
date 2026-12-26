"use client";
import type { RunView } from "@/core/events";
import { patchedInto, portsOf, type Flow, type FlowNode, type Kind, type NodeOf, type Port } from "@/core/flow";
import { modelById, PROVIDERS, type Provider } from "@/core/models";
import type { Issue } from "@/core/validate";
import { Handle, Position, useConnection, type NodeProps } from "@xyflow/react";
import { createContext, useContext, type ReactNode } from "react";
import { JackArt, Led, Screws, type LedState } from "./bits";

const WIDTH: Record<Kind, number> = { input: 224, agent: 296, router: 224, approval: 232, output: 224, model: 196, tools: 208, memory: 196 };
export const KIND_NAME: Record<Kind, string> = { input: "Input", agent: "Agent", router: "Router", approval: "Approval", output: "Output", model: "Model", tools: "Tools", memory: "Memory" };

export type Rack = { flow: Flow; view: RunView | null; issues: Issue[]; configured: Record<Provider, boolean> };
export const RackContext = createContext<Rack>({ flow: { nodes: [], edges: [], limits: { maxSteps: 50, maxUsd: 1 } }, view: null, issues: [], configured: { anthropic: true, openai: true, google: true, local: true, sim: true } });

/** The run each model module is serving right now, if any. */
const serving = ({ flow, view }: Rack, model: NodeOf<"model">) =>
  view?.status === "running" && flow.edges.some((e) => e.source === model.id && view.nodes[e.target]?.status === "running" && view.nodes[e.target]?.model === model.config.model);

/** The latest routing decision that had this model in it, if the model lost its turn. */
function passedOver({ flow, view }: Rack, model: NodeOf<"model">) {
  const step = view?.steps.findLast((s) => s.detail.some((d) => d.type === "model.routed") && flow.edges.some((e) => e.source === model.id && e.target === s.node));
  if (step?.detail.some((d) => d.type === "model.failed" && d.model === model.config.model)) return "Failed, moved on";
  return step?.detail.some((d) => d.type === "model.routed" && d.ranking.some((r) => r.model === model.config.model && !r.ok)) ? "Skipped" : null;
}

export function ledOf(rack: Rack, n: FlowNode): { led: LedState; text: string } {
  const run = rack.view?.nodes[n.id];
  if (n.kind === "model") {
    const provider = modelById(n.config.model)?.provider;
    if (provider && !rack.configured[provider]) return { led: "wait", text: provider === "local" ? "No server set" : "No API key" };
    if (serving(rack, n)) return { led: "run", text: "Answering" };
    const lost = passedOver(rack, n);
    return lost ? { led: "bad", text: lost } : { led: "off", text: "" };
  }
  if (n.kind === "input") return rack.view?.start ? { led: "ok", text: "" } : { led: "off", text: "" };
  if (run) return { running: { led: "run" as const, text: "Running" }, waiting: { led: "wait" as const, text: "Waiting for you" }, done: { led: "ok" as const, text: run.laps > 1 ? `Done, ${run.laps} laps` : "Done" }, failed: { led: "bad" as const, text: "Failed" } }[run.status];
  const issue = !rack.view && rack.issues.find((i) => i.node === n.id);
  return issue ? { led: issue.level === "error" ? "bad" : "wait", text: issue.level === "error" ? "Needs attention" : "Check this" } : { led: "off", text: "" };
}

function Jack({ port, type, position, className = "" }: { port: Port; type: "source" | "target"; position: Position; className?: string }) {
  const { flow } = useContext(RackContext);
  // While a cable is in the hand, jacks it fits light up and the rest step back.
  const fit = useConnection((c) => {
    if (!c.inProgress || !c.fromHandle) return null;
    const from = flow.nodes.find((n) => n.id === c.fromHandle.nodeId);
    const signal = from && [...portsOf(from).in, ...portsOf(from).out].find((p) => p.id === c.fromHandle.id)?.signal;
    return signal === port.signal && c.fromHandle.type !== type;
  });
  return (
    <Handle id={port.id} type={type} position={position} aria-label={`${port.label} jack`}
      className={`jack !static !transform-none ${fit === false ? "opacity-35" : ""} ${fit ? "[&_.jack-ring]:[filter:brightness(1.25)_drop-shadow(0_0_7px_#fff)]" : ""} ${className}`}>
      <span className="pointer-events-none"><JackArt signal={port.signal} /></span>
    </Handle>
  );
}

function Face({ n, selected, jackIn, jackOut, children }: { n: FlowNode; selected: boolean; jackIn?: ReactNode; jackOut?: ReactNode; children?: ReactNode }) {
  const rack = useContext(RackContext);
  const { led, text } = ledOf(rack, n);
  const stepping = rack.view && !rack.view.nodes[n.id] && n.kind !== "input" && n.kind !== "model" && n.kind !== "tools" && n.kind !== "memory" && rack.view.end !== null;
  return (
    <div className={`faceplate shadow-(--drop) ${stepping ? "brightness-[0.72]" : ""} ${selected ? "outline-2 outline-offset-2 outline-white" : ""} ${led === "run" ? "outline-2 outline-offset-2 outline-flow" : led === "wait" && rack.view ? "outline-2 outline-offset-2 outline-tools" : ""}`} style={{ width: WIDTH[n.kind] }}>
      <Screws />
      <div className="flex items-center gap-2.5 px-4 pb-2 pt-3.5">
        {jackIn}
        <div className="min-w-0 flex-1">
          <div className="wide truncate text-[14px] leading-tight">{n.label}</div>
          <div className="flex items-center gap-1.5 text-[11.5px] leading-tight text-ink-2"><Led on={led} />{text || KIND_NAME[n.kind]}</div>
        </div>
        {jackOut}
      </div>
      {children}
    </div>
  );
}

const Screen = ({ text, live, empty, lines = 4 }: { text: string; live?: boolean; empty: string; lines?: number }) => (
  <div className="screen mx-4 mb-3.5 px-2.5 py-1.5">
    <div className={`flex overflow-hidden ${live ? "flex-col-reverse" : "flex-col"}`} style={{ height: lines * 18.15 }}>
      <div className={`whitespace-pre-wrap break-words ${text ? "" : "text-screen-dim"} ${live ? "caret" : ""}`}>{(live ? text.slice(-600) : text.slice(0, 400)) || empty}</div>
    </div>
  </div>
);

/** A dial whose angle is the value. */
const Dial = ({ value, max, label }: { value: number; max: number; label: string }) => (
  <div className="flex flex-col items-center gap-1">
    <span className="text-[11px] font-medium leading-none">{label}</span>
    <svg width="26" height="26" viewBox="0 0 28 28" role="img" aria-label={`${label}: ${value}`}>
      <circle cx="14" cy="14" r="12.5" fill="#15181a" stroke="rgb(0 0 0 / 0.5)" />
      <circle cx="14" cy="14" r="8.5" fill="var(--metal)" stroke="rgb(0 0 0 / 0.4)" />
      <g transform={`rotate(${-140 + (280 * Math.min(value, max)) / max} 14 14)`} strokeWidth="2.2"><path d="M14 13V5.5" stroke="#16191c" /><path d="M14 5V1.8" stroke="#fff" /></g>
    </svg>
  </div>
);

function useNode<K extends Kind>(id: string): NodeOf<K> {
  return useContext(RackContext).flow.nodes.find((n) => n.id === id) as NodeOf<K>;
}
const flowIn = { id: "in", signal: "flow", label: "In" } as const;
const flowOut = { id: "out", signal: "flow", label: "Out" } as const;
const In = () => <Jack port={flowIn} type="target" position={Position.Left} />;
const Out = () => <Jack port={flowOut} type="source" position={Position.Right} />;

function InputModule({ id, selected }: NodeProps) {
  const n = useNode<"input">(id);
  const { view } = useContext(RackContext);
  if (!n) return null;
  return <Face n={n} selected={!!selected} jackOut={<Out />}><Screen text={view?.input || n.config.sample} empty="Type a sample in the inspector" /></Face>;
}

function AgentModule({ id, selected }: NodeProps) {
  const n = useNode<"agent">(id);
  const { view, flow } = useContext(RackContext);
  if (!n) return null;
  const run = view?.nodes[id];
  const running = run?.status === "running";
  const calling = view?.steps.findLast((s) => s.node === id && s.status === "running");
  const ask = run?.status === "waiting" && view?.approvals.find((a) => a.node === id);
  const text = ask ? `Wants to call ${ask.title}. Approve or reject it.` : running && !run.text && calling?.kind === "tool" ? `Calling ${calling.title}…` : run?.text ?? n.config.system;
  return (
    <Face n={n} selected={!!selected} jackIn={<In />} jackOut={<Out />}>
      <Screen text={text} live={running} empty={running ? "Thinking" : run ? "Said nothing" : "No instructions yet"} />
      <div className="grid grid-cols-4 border-t border-edge px-3 pb-2 pt-1.5">
        {portsOf(n).in.slice(1).map((p) => {
          const plugged = patchedInto(flow, id, p.signal as "model").length;
          return (
            <div key={p.id} className="flex flex-col items-center gap-1">
              <span className="text-[11px] font-medium leading-none">{p.label}{plugged > 1 ? ` ×${plugged}` : ""}</span>
              <Jack port={p} type="target" position={Position.Bottom} />
            </div>
          );
        })}
        <Dial label="Turns" value={n.config.maxTurns} max={30} />
      </div>
    </Face>
  );
}

const Exit = ({ port, taken, note }: { port: Port; taken: boolean; note?: string }) => (
  <div className={`flex items-center justify-end gap-2.5 py-1 pl-4 pr-4 text-[13px] ${taken ? "bg-flow/25 font-semibold" : ""}`}>
    {note && <span className="mono mr-auto truncate text-ink-2">{note}</span>}
    <span className="truncate">{port.label}</span>
    <Jack port={port} type="source" position={Position.Right} />
  </div>
);

function RouterModule({ id, selected }: NodeProps) {
  const n = useNode<"router">(id);
  const { view, flow } = useContext(RackContext);
  if (!n) return null;
  const ports = portsOf(n);
  const jack = ports.in.find((p) => p.id === "model");
  return (
    <Face n={n} selected={!!selected} jackIn={<In />}>
      <div className="rule border-t border-edge pb-1.5">
        {n.config.branches.map((b, i) => (
          <Exit key={b.id} port={ports.out[i]!} taken={flow.edges.some((e) => e.source === id && e.sourcePort === b.id && view?.cables[e.id])}
            note={n.config.mode === "model" || b.test === "else" ? undefined : b.test === "lap" ? `lap ${b.value}` : `“${b.value}”`} />
        ))}
        {jack && (
          <div className="flex items-center gap-2 px-4 pb-1 pt-1.5"><Jack port={jack} type="target" position={Position.Bottom} /><span className="text-[11px] font-medium">Model decides</span></div>
        )}
      </div>
    </Face>
  );
}

function ApprovalModule({ id, selected }: NodeProps) {
  const n = useNode<"approval">(id);
  const { view, flow } = useContext(RackContext);
  if (!n) return null;
  return (
    <Face n={n} selected={!!selected} jackIn={<In />}>
      <Screen text={n.config.question} empty="Ask a question" lines={2} />
      <div className="rule border-t border-edge pb-1.5">
        {portsOf(n).out.map((p) => <Exit key={p.id} port={p} taken={flow.edges.some((e) => e.source === id && e.sourcePort === p.id && view?.cables[e.id])} />)}
      </div>
    </Face>
  );
}

function OutputModule({ id, selected }: NodeProps) {
  const n = useNode<"output">(id);
  const { view } = useContext(RackContext);
  if (!n) return null;
  const text = view?.nodes[id]?.text || (view ? "" : n.config.template === "{{last}}" ? "" : n.config.template);
  return <Face n={n} selected={!!selected} jackIn={<In />}><Screen text={text} empty={view && view.end === null ? "Waiting for the answer" : "The answer lands here"} /></Face>;
}

const Up = ({ signal, label }: { signal: "model" | "tools" | "memory"; label: string }) => <Jack port={{ id: signal, signal, label }} type="source" position={Position.Top} />;

function ModelModule({ id, selected }: NodeProps) {
  const n = useNode<"model">(id);
  if (!n) return null;
  const m = modelById(n.config.model);
  return (
    <Face n={n} selected={!!selected} jackIn={<Up signal="model" label="Model" />}>
      <div className="screen mx-4 mb-3.5 px-2.5 py-1.5">
        <div className="truncate">{m?.name ?? n.config.model}</div>
        <div className="truncate text-screen-dim">{!m ? "Not in the catalogue" : m.usd.in ? `$${m.usd.in} in, $${m.usd.out} out` : `${PROVIDERS[m.provider].name}, free`}</div>
      </div>
    </Face>
  );
}

function ToolsModule({ id, selected }: NodeProps) {
  const n = useNode<"tools">(id);
  const { view } = useContext(RackContext);
  if (!n) return null;
  return (
    <Face n={n} selected={!!selected} jackIn={<Up signal="tools" label="Tools" />}>
      <ul className="rule border-t border-edge pb-3 text-[12px]">
        {!n.config.tools.length && <li className="px-4 py-1.5 text-ink-2">No tools switched on</li>}
        {n.config.tools.map((t) => {
          const calls = view?.steps.filter((s) => s.kind === "tool" && s.title === t.name) ?? [];
          return (
            <li key={t.name} className="flex items-center gap-2 px-4 py-1">
              <Led on={calls.some((c) => c.status === "running") ? "run" : calls.length ? "ok" : "off"} />
              <span className="mono min-w-0 flex-1 truncate">{t.name}</span>
              {t.policy === "ask" && <span className="rounded-[2px] bg-ink px-1 text-[10.5px] font-semibold text-plate">Asks</span>}
            </li>
          );
        })}
      </ul>
    </Face>
  );
}

function MemoryModule({ id, selected }: NodeProps) {
  const n = useNode<"memory">(id);
  if (!n) return null;
  const { window, recall, write, scope } = n.config;
  return (
    <Face n={n} selected={!!selected} jackIn={<Up signal="memory" label="Memory" />}>
      <div className="flex items-center gap-3 border-t border-edge px-4 pb-2.5 pt-1.5">
        <Dial label="Window" value={window} max={100} /><Dial label="Recall" value={recall} max={20} />
        <p className="text-[11.5px] leading-snug text-ink-2">{write ? "Writes" : "Read only"}<br />{scope === "agent" ? "All chats" : "This chat"}</p>
      </div>
    </Face>
  );
}

export const nodeTypes = { input: InputModule, agent: AgentModule, router: RouterModule, approval: ApprovalModule, output: OutputModule, model: ModelModule, tools: ToolsModule, memory: MemoryModule };
