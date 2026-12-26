"use client";
import { canPatch, edgeId, isStep, patchedInto, STRATEGIES, type Branch, type Flow, type FlowNode, type Kind, type NodeOf, type Strategy } from "@/core/flow";
import { modelById, MODELS, PROVIDERS, type Provider } from "@/core/models";
import type { Issue } from "@/core/validate";
import type { StudioTool } from "@/ui/types";
import Link from "next/link";
import { useRef } from "react";
import { Button, Choice, Field, Icon, JackArt, Note, Toggle } from "../bits";
import { usd } from "../format";
import { KIND_NAME } from "../modules";
import { newNode } from "./palette";

type Edit = (change: (flow: Flow) => Flow, key?: string) => void;
type Props = {
  flow: Flow; node: FlowNode | undefined; issues: Issue[]; configured: Record<Provider, boolean>; tools: StudioTool[] | null;
  name: string; description: string; onMeta: (patch: { name?: string; description?: string }) => void; onEdit: Edit; onSelect: (id: string | null) => void;
};

const ABOUT: Record<Kind, string> = {
  input: "Where a run starts. The sample is used when you press Run.",
  agent: "Thinks, calls tools, and answers. It needs at least one model patched in.",
  router: "Sends the run down one path. Rules are checked top to bottom.",
  approval: "Stops the run until a person answers. The worker is free while it waits.",
  output: "Ends the run and shapes the final answer.",
  model: "Patch one model into several agents, or several into one agent as fallbacks.",
  tools: "Tools from one source. Each can run by itself or ask you first.",
  memory: "What an agent remembers between messages.",
};

export function ModelSelect({ value, configured, onChange, label }: { value: string; configured: Record<Provider, boolean>; onChange: (id: string) => void; label?: string }) {
  return (
    <select className="field" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {!modelById(value) && <option value={value}>{value || "Choose a model"}</option>}
      {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
        <optgroup key={p} label={`${PROVIDERS[p].name}${configured[p] ? "" : p === "local" ? " (LOCAL_LLM_URL not set)" : " (no API key)"}`}>
          {MODELS.filter((m) => m.provider === p).map((m) => <option key={m.id} value={m.id}>{m.name}{m.usd.in ? `, $${m.usd.in} / $${m.usd.out}` : ""}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

export function Inspector(p: Props) {
  const { node, flow, issues, onEdit } = p;
  if (!node) return <Whole {...p} />;
  const mine = issues.filter((i) => i.node === node.id);
  const set = (config: object, key = "config") => onEdit((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === node.id ? ({ ...n, config: { ...n.config, ...config } } as FlowNode) : n)) }), `${node.id} ${key}`);
  return (
    <div className="space-y-5 p-4" key={node.id}>
      <div>
        <div className="mb-2 flex items-center gap-2"><h2 className="wide flex-1 text-lg">{KIND_NAME[node.kind]}</h2>
          <Button kind="bare" onClick={() => { p.onSelect(null); onEdit((f) => ({ ...f, nodes: f.nodes.filter((n) => n.id !== node.id), edges: f.edges.filter((e) => e.source !== node.id && e.target !== node.id) })); }}><Icon name="trash" />Remove</Button>
        </div>
        <p className="text-sm text-ink-2">{ABOUT[node.kind]}</p>
      </div>
      {mine.map((i) => <Note key={i.message} tone={i.level === "error" ? "bad" : "warn"}>{i.message}</Note>)}
      <Field label="Name" hint={isStep(node) && node.kind !== "input" ? <>Others can use its answer as <code className="mono">{`{{nodes.${node.id}}}`}</code></> : undefined}>
        <input className="field" maxLength={60} value={node.label} onChange={(e) => { const label = e.target.value; if (label) onEdit((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === node.id ? { ...n, label } : n)) }), `${node.id} label`); }} />
      </Field>
      <Form {...p} node={node} set={set} />
    </div>
  );
}

function Whole({ flow, issues, name, description, onMeta, onEdit, onSelect }: Props) {
  return (
    <div className="space-y-5 p-4">
      <div><h2 className="wide mb-2 text-lg">This agent</h2><p className="text-sm text-ink-2">Select a module to edit it. Drag from a jack to patch it, or pull a plug out to move it.</p></div>
      <Field label="Name"><input className="field" maxLength={60} value={name} onChange={(e) => e.target.value && onMeta({ name: e.target.value })} /></Field>
      <Field label="Description" hint="Other agents read this when they decide whether to call it over MCP."><textarea className="field" rows={3} maxLength={300} value={description} onChange={(e) => onMeta({ description: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Step limit"><Num value={flow.limits.maxSteps} min={5} max={200} onChange={(maxSteps) => onEdit((f) => ({ ...f, limits: { ...f.limits, maxSteps } }), "limits")} /></Field>
        <Field label="Budget per run, $"><Num value={flow.limits.maxUsd} min={0.001} max={100} step={0.05} onChange={(maxUsd) => onEdit((f) => ({ ...f, limits: { ...f.limits, maxUsd } }), "limits")} /></Field>
      </div>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Checks</h3>
        {!issues.length ? <p className="text-sm text-ink-2">Everything is patched. Ready to run.</p> : (
          <ul className="space-y-2">{issues.map((i) => (
            <li key={i.message}><button type="button" disabled={!i.node} onClick={() => i.node && onSelect(i.node)} className="block w-full text-left enabled:hover:brightness-105"><Note tone={i.level === "error" ? "bad" : "warn"}>{i.message}</Note></button></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}

const Num = ({ value, min, max, step = 1, onChange }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) => (
  <input type="number" className="field" defaultValue={value} key={value} min={min} max={max} step={step}
    onBlur={(e) => { const v = Number(e.target.value); const ok = Number.isFinite(v) && e.target.value !== "" ? Math.min(max, Math.max(min, step === 1 ? Math.round(v) : v)) : value; e.target.value = String(ok); if (ok !== value) onChange(ok); }}
    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
);

/** A textarea that can insert {{names}} at the cursor. */
function Template({ value, onChange, flow, self, rows, label }: { value: string; onChange: (v: string) => void; flow: Flow; self: string; rows: number; label: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const names = ["input", "last", ...flow.nodes.filter((n) => isStep(n) && n.kind !== "input" && n.kind !== "output" && n.id !== self).map((n) => `nodes.${n.id}`)];
  const insert = (name: string) => {
    const el = box.current!;
    const text = `{{${name}}}`;
    const at = el.selectionStart;
    onChange(value.slice(0, at) + text + value.slice(el.selectionEnd));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(at + text.length, at + text.length); });
  };
  return (
    <div>
      <Field label={label}><textarea ref={box} className="field mono" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
      <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="Insert a value">
        {names.map((n) => <button key={n} type="button" onClick={() => insert(n)} className="mono rounded-[2px] border border-edge-2 px-1.5 py-0.5 hover:bg-plate-hi">{n}</button>)}
      </div>
    </div>
  );
}

/** What is plugged into one jack, as a list. The keyboard way to do what cables do by hand. */
function Plugged({ flow, id, kind, onEdit, onSelect, configured }: { flow: Flow; id: string; kind: "model" | "tools" | "memory"; onEdit: Edit; onSelect: Props["onSelect"]; configured: Props["configured"] }) {
  const here = patchedInto(flow, id, kind);
  const free = flow.nodes.filter((n) => n.kind === kind && !here.some((h) => h.id === n.id));
  const cable = (source: string) => ({ source, sourcePort: kind, target: id, targetPort: kind });
  const plug = (f: Flow, source: string): Flow => (canPatch(f, cable(source)) ? { ...f, edges: [...f.edges, { id: edgeId(cable(source)), ...cable(source) }] } : f);
  const self = flow.nodes.find((n) => n.id === id)!;
  const full = kind === "memory" && here.length > 0;
  const title = { model: "Models", tools: "Tools", memory: "Memory" }[kind];
  return (
    <section>
      <h3 className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><JackArt signal={kind} size={15} />{title}</h3>
      <ul className="rule rounded-[2px] border border-edge">
        {!here.length && <li className="px-3 py-2 text-sm text-ink-2">Nothing plugged in</li>}
        {here.map((n, i) => (
          <li key={n.id} className="flex items-center gap-1 py-1 pl-3 pr-1 text-sm">
            {n.kind === "model" ? (
              <>
                <span className="mono w-4 text-ink-2">{i + 1}</span>
                <div className="min-w-0 flex-1 py-0.5"><ModelSelect label={`Model in ${n.label}`} value={n.config.model} configured={configured} onChange={(model) => onEdit((f) => ({ ...f, nodes: f.nodes.map((x) => (x.id === n.id && x.kind === "model" ? { ...x, config: { model } } : x)) }))} /></div>
                {here.length > 1 && <Button kind="bare" className="px-1.5" disabled={i === 0} aria-label={`Move ${n.label} up`} onClick={() => onEdit((f) => {
                  const order = f.edges.filter((e) => e.target === id && e.targetPort === "model");
                  const a = f.edges.indexOf(order[i]!), b = f.edges.indexOf(order[i - 1]!);
                  return { ...f, edges: f.edges.with(a, order[i - 1]!).with(b, order[i]!) };
                })}><Icon name="up" size={14} /></Button>}
              </>
            ) : <button type="button" className="min-w-0 flex-1 truncate py-1.5 text-left font-medium underline-offset-2 hover:underline" onClick={() => onSelect(n.id)}>{n.label}</button>}
            <Button kind="bare" className="px-1.5" aria-label={`Unplug ${n.label}`} onClick={() => onEdit((f) => ({ ...f, edges: f.edges.filter((e) => e.id !== edgeId(cable(n.id))) }))}><Icon name="close" size={14} /></Button>
          </li>
        ))}
      </ul>
      {!full && (
        <select className="field mt-1.5" value="" aria-label={`Plug in ${title.toLowerCase()}`} onChange={(e) => {
          const pick = e.target.value;
          onEdit((f) => {
            if (pick !== "new") return plug(f, pick);
            const n = newNode(f, kind, { x: self.position.x + (kind === "model" ? -110 : kind === "tools" ? 90 : 310) + here.length * 40, y: self.position.y + 310 + here.length * 40 });
            return plug({ ...f, nodes: [...f.nodes, n] }, n.id);
          });
        }}>
          <option value="">Plug in…</option>
          {free.map((n) => <option key={n.id} value={n.id}>{n.label}{n.kind === "model" ? `, ${modelById(n.config.model)?.name ?? n.config.model}` : ""}</option>)}
          <option value="new">A new {KIND_NAME[kind].toLowerCase()} module</option>
        </select>
      )}
    </section>
  );
}

type FormProps<K extends Kind = Kind> = Omit<Props, "node"> & { node: NodeOf<K>; set: (config: object, key?: string) => void };

function Form(p: FormProps) {
  const { node, set } = p;
  switch (node.kind) {
    case "input": return <Field label="Sample message"><textarea className="field" rows={5} value={node.config.sample} onChange={(e) => set({ sample: e.target.value })} /></Field>;
    case "output": return <Template label="Answer" flow={p.flow} self={node.id} rows={4} value={node.config.template} onChange={(template) => set({ template })} />;
    case "approval": return <Template label="Question" flow={p.flow} self={node.id} rows={3} value={node.config.question} onChange={(question) => set({ question })} />;
    case "agent": return <AgentForm {...(p as FormProps<"agent">)} />;
    case "router": return <RouterForm {...(p as FormProps<"router">)} />;
    case "model": return <ModelForm {...(p as FormProps<"model">)} />;
    case "tools": return <ToolsForm {...(p as FormProps<"tools">)} />;
    case "memory": return <MemoryForm {...(p as FormProps<"memory">)} />;
  }
}

function AgentForm(p: FormProps<"agent">) {
  const { node, flow, set } = p;
  const c = node.config;
  return (
    <>
      <Plugged {...p} id={node.id} kind="model" />
      {patchedInto(flow, node.id, "model").length > 1 && (
        <Field label="When several are plugged in" hint={STRATEGIES[c.strategy]}>
          <select className="field" value={c.strategy} onChange={(e) => set({ strategy: e.target.value as Strategy })}>
            <option value="priority">Go in order</option><option value="cheapest">Cheapest first</option><option value="fastest">Fastest first</option><option value="adaptive">Match the difficulty</option>
          </select>
        </Field>
      )}
      <Field label="Instructions"><textarea className="field" rows={9} value={c.system} onChange={(e) => set({ system: e.target.value }, "system")} /></Field>
      <Template label="Message it receives" flow={flow} self={node.id} rows={3} value={c.prompt} onChange={(prompt) => set({ prompt }, "prompt")} />
      <Plugged {...p} id={node.id} kind="tools" />
      <Plugged {...p} id={node.id} kind="memory" />
      <Field label="Turn limit" hint="Model calls it may make before it has to answer."><Num value={c.maxTurns} min={1} max={30} onChange={(maxTurns) => set({ maxTurns })} /></Field>
    </>
  );
}

function RouterForm(p: FormProps<"router">) {
  const { node, set, flow, onEdit } = p;
  const { mode, branches } = node.config;
  const change = (i: number, patch: Partial<Branch>, key: string) => set({ branches: branches.map((b, j) => (i === j ? { ...b, ...patch } : b)) }, `${key}${i}`);
  return (
    <>
      <Choice name="How it decides" value={mode} options={[{ value: "rules", label: "Rules" }, { value: "model", label: "A model" }]} onChange={(m) => onEdit((f) => ({
        ...f, nodes: f.nodes.map((n) => (n.id === node.id && n.kind === "router" ? { ...n, config: { ...n.config, mode: m } } : n)),
        edges: m === "rules" ? f.edges.filter((e) => !(e.target === node.id && e.targetPort === "model")) : f.edges,
      }))} />
      {mode === "model" && <Plugged {...p} id={node.id} kind="model" />}
      <ol className="space-y-3">
        {branches.map((b, i) => (
          <li key={b.id} className="space-y-2 border-l-4 border-flow bg-plate-hi/60 p-3">
            <div className="flex items-end gap-2">
              <div className="flex-1"><Field label={b.test === "else" ? "Otherwise, go to" : "Path name"}><input className="field" maxLength={40} value={b.label} onChange={(e) => e.target.value && change(i, { label: e.target.value }, "label")} /></Field></div>
              {b.test !== "else" && branches.length > 2 && <Button kind="bare" aria-label={`Remove path ${b.label}`} onClick={() => onEdit((f) => ({
                ...f, nodes: f.nodes.map((n) => (n.id === node.id ? ({ ...n, config: { mode, branches: branches.filter((_, j) => j !== i) } } as FlowNode) : n)),
                edges: f.edges.filter((e) => !(e.source === node.id && e.sourcePort === b.id)),
              }))}><Icon name="trash" /></Button>}
            </div>
            {b.test !== "else" && mode === "rules" && (
              <div className="flex gap-2">
                <select className="field w-auto" aria-label="Condition" value={b.test} onChange={(e) => change(i, { test: e.target.value as Branch["test"], value: e.target.value === "lap" ? "3" : "" }, "test")}><option value="contains">Text contains</option><option value="lap">Lap reaches</option></select>
                <input className="field" aria-label="Value" type={b.test === "lap" ? "number" : "text"} min={1} value={b.value} onChange={(e) => change(i, { value: e.target.value }, "value")} />
              </div>
            )}
            {mode === "model" && <Field label="Choose this when"><input className="field" value={b.value} onChange={(e) => change(i, { value: e.target.value }, "value")} /></Field>}
          </li>
        ))}
      </ol>
      {branches.length < 8 && <Button onClick={() => {
        let k = branches.length; while (branches.some((b) => b.id === `path-${k}`)) k++;
        set({ branches: branches.toSpliced(-1, 0, { id: `path-${k}`, label: `Path ${k}`, test: "contains", value: "" }) }, "");
      }}><Icon name="plus" />Add a path</Button>}
      {flow.edges.some((e) => e.source === node.id) || <Note tone="plain">Drag from the jacks on its right edge to send each path somewhere.</Note>}
    </>
  );
}

function ModelForm({ node, set, configured }: FormProps<"model">) {
  const m = modelById(node.config.model);
  const ready = m && configured[m.provider];
  return (
    <>
      <Field label="Model"><ModelSelect value={node.config.model} configured={configured} onChange={(model) => set({ model })} /></Field>
      {m && (
        <dl className="screen grid grid-cols-[auto_1fr] gap-x-4 px-3 py-2.5">
          {[["Provider", PROVIDERS[m.provider].name], ["Input", `${usd(m.usd.in)} per M tokens`], ["Cached", `${usd(m.usd.cached)} per M tokens`], ["Output", `${usd(m.usd.out)} per M tokens`], ["Context", `${m.context.toLocaleString("en-US")} tokens`]].map(([k, v]) => <div key={k} className="contents"><dt className="text-screen-dim">{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      {m && <p className="text-sm text-ink-2">{m.note}.</p>}
      {m && !ready && <Note tone="warn">Set <code className="mono">{PROVIDERS[m.provider].env}</code> and restart to use this model. Until then, runs skip to the next model in line.</Note>}
    </>
  );
}

function ToolsForm({ node, set, tools }: FormProps<"tools">) {
  const { source, tools: chosen } = node.config;
  const from = tools?.find((s) => s.id === source);
  return (
    <>
      <Field label="Source"><select className="field" value={source} onChange={(e) => set({ source: e.target.value, tools: [] })}>
        {!from && <option value={source}>{source}</option>}
        {tools?.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === "builtin" ? "" : ", MCP"}</option>)}
      </select></Field>
      {!tools && <p className="text-sm text-ink-2">Asking the servers what they offer…</p>}
      {from?.error && <Note tone="bad">{from.error}</Note>}
      {tools && !from && <Note tone="bad">There is no source called “{source}”. Add it on the Tools page.</Note>}
      <ul className="rule border-y border-edge">
        {from?.tools.map((t) => {
          const on = chosen.find((c) => c.name === t.name);
          return (
            <li key={t.name} className="py-2.5">
              <Toggle checked={!!on} label={<span className="mono">{t.name}</span>} hint={t.description} onChange={(v) => set({ tools: v ? [...chosen, { name: t.name, policy: t.readOnly ? "auto" : "ask" }] : chosen.filter((c) => c.name !== t.name) })} />
              {on && <div className="ml-11 mt-1.5"><Choice name={`${t.name} runs`} value={on.policy} options={[{ value: "auto", label: "By itself" }, { value: "ask", label: "After I approve" }]} onChange={(policy) => set({ tools: chosen.map((c) => (c.name === t.name ? { ...c, policy } : c)) })} />
                {!t.readOnly && on.policy === "auto" && <p className="mt-1 text-[13px] text-ink-2">This tool changes things. It will run without asking.</p>}</div>}
            </li>
          );
        })}
      </ul>
      <Link href="/studio/tools" className="text-sm font-semibold underline underline-offset-2">Manage tool servers</Link>
    </>
  );
}

function MemoryForm({ node, set }: FormProps<"memory">) {
  const c = node.config;
  return (
    <>
      <Slide label="Recent messages" value={c.window} max={100} hint="Sent along word for word." onChange={(window) => set({ window }, "window")} />
      <Slide label="Facts to recall" value={c.recall} max={20} hint="Ranked by words in common with the message, importance and age." onChange={(recall) => set({ recall }, "recall")} />
      <Toggle label="May write new facts" checked={c.write} onChange={(write) => set({ write })} hint="Gives the agent a remember tool." />
      <div><span className="mb-1.5 block text-[13px] font-semibold">Facts are shared with</span><Choice name="Facts are shared with" value={c.scope} options={[{ value: "conversation", label: "This conversation" }, { value: "agent", label: "Every conversation" }]} onChange={(scope) => set({ scope })} /></div>
      {c.scope === "agent" && c.write && <Note tone="warn">Anyone who talks to this agent can teach it something everyone else will hear. Keep this off for public agents.</Note>}
    </>
  );
}
const Slide = ({ label, value, max, hint, onChange }: { label: string; value: number; max: number; hint: string; onChange: (v: number) => void }) => (
  <Field label={label} hint={hint}><span className="flex items-center gap-3"><input type="range" className="flex-1 accent-(--color-memory)" min={0} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} /><output className="mono w-8 text-right">{value}</output></span></Field>
);
