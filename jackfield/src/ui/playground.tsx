"use client";
import { RECALL_WEIGHTS, type MemoryHit, type RunEvent } from "@/core/events";
import { modelById, type Provider } from "@/core/models";
import { refs } from "@/core/template";
import type { StudioAgent } from "@/server/agents";
import type { TakeResult } from "@/db";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Choice, Field, Icon, Led, Note } from "./bits";
import { ModelSelect } from "./builder/inspector";
import { api, message, stream } from "./client";
import { ago, count, ms, plural, usd } from "./format";

export type Take = { id: string; system: string; prompt: string; vars: Record<string, string>; results: TakeResult[]; createdAt: string | Date };
export type Source = { agentId: string; agent: string; nodeId: string; label: string; system: string; prompt: string };
type Props = { takes: Take[]; sources: Source[]; agents: { id: string; name: string }[]; configured: Record<Provider, boolean>; first: string[] };

export function Playground(p: Props) {
  const [tab, setTab] = useState<"prompt" | "memory">("prompt");
  return (
    <>
      <div className="mb-6"><Choice name="Playground" value={tab} options={[{ value: "prompt", label: "Prompts" }, { value: "memory", label: "Memory" }]} onChange={setTab} /></div>
      <div hidden={tab !== "prompt"}><Prompts {...p} /></div>
      {tab === "memory" && <Memory agents={p.agents} />}
    </>
  );
}

type Col = TakeResult & { state: "idle" | "waiting" | "streaming" | "done" };
const blank = (model: string): Col => ({ model, text: "", error: null, ms: 0, firstTokenMs: 0, tokensIn: 0, tokensOut: 0, usd: 0, state: "idle" });

function Prompts({ takes: firstTakes, sources, configured, first }: Props) {
  const [system, setSystem] = useState("You explain things to a curious ten-year-old.");
  const [prompt, setPrompt] = useState("Explain {{topic}} in three sentences.");
  const [vars, setVars] = useState<Record<string, string>>({ topic: "why the sky is blue" });
  const [cols, setCols] = useState(() => first.map(blank));
  const [takes, setTakes] = useState(firstTakes);
  const [from, setFrom] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const names = refs(system + prompt);
  const patch = (model: string, change: (c: Col) => Partial<Col>) => setCols((all) => all.map((c) => (c.model === model ? { ...c, ...change(c) } : c)));

  const send = async () => {
    stop.current = new AbortController();
    setBusy(true); setError(null); setSaved(null);
    setCols((all) => all.map((c) => ({ ...blank(c.model), state: "waiting" })));
    try {
      for await (const e of stream<RunEvent | { type: "take"; take: Take }>("/api/studio/playground", { system, prompt, vars: Object.fromEntries(names.map((n) => [n, vars[n] ?? ""])), models: cols.map((c) => c.model) }, stop.current.signal)) {
        if (e.type === "token") patch(e.node, (c) => ({ text: c.text + e.text, state: "streaming" }));
        else if (e.type === "model.finished") patch(e.node, () => ({ text: e.text, ms: e.ms, firstTokenMs: e.firstTokenMs, tokensIn: e.tokensIn, tokensOut: e.tokensOut, usd: e.usd, state: "done" }));
        else if (e.type === "model.failed") patch(e.node, () => ({ error: e.error, state: "done" }));
        else if (e.type === "take") setTakes((t) => [e.take, ...t].slice(0, 30));
      }
    } catch (e) { if (!stop.current.signal.aborted) setError(message(e)); }
    setCols((all) => all.map((c) => (c.state === "done" ? c : { ...c, state: "idle" })));
    setBusy(false);
  };
  const load = (key: string) => {
    const s = sources.find((x) => `${x.agentId}/${x.nodeId}` === key) ?? null;
    setFrom(s); setSaved(null);
    if (s) { setSystem(s.system); setPrompt(s.prompt); }
  };
  const apply = async () => {
    setError(null);
    try {
      const { agent } = await api<{ agent: StudioAgent }>("GET", `/api/studio/agents/${from!.agentId}`);
      const flow = { ...agent.draft, nodes: agent.draft.nodes.map((n) => (n.id === from!.nodeId && n.kind === "agent" ? { ...n, config: { ...n.config, system, prompt } } : n)) };
      await api("PUT", `/api/studio/agents/${agent.id}`, { rev: agent.rev, name: agent.name, description: agent.description, flow });
      setSaved(`Saved to the draft of ${from!.agent}. Deploy it to go live.`);
    } catch (e) { setError(message(e)); }
  };
  const recall = (t: Take) => { setSystem(t.system); setPrompt(t.prompt); setVars(t.vars); setCols(t.results.map((r) => ({ ...r, state: "done" }))); setFrom(null); scrollTo({ top: 0, behavior: "smooth" }); };

  const finished = cols.filter((c) => c.state === "done" && !c.error);
  const best = (k: "firstTokenMs" | "ms" | "usd") => (finished.length > 1 && new Set(finished.map((c) => c[k])).size > 1 ? Math.min(...finished.map((c) => c[k])) : null);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
      <form className="faceplate space-y-4 p-4 lg:sticky lg:top-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <Field label="Load from an agent"><select className="field" value={from ? `${from.agentId}/${from.nodeId}` : ""} onChange={(e) => load(e.target.value)}><option value="">Nothing loaded</option>{sources.map((s) => <option key={`${s.agentId}/${s.nodeId}`} value={`${s.agentId}/${s.nodeId}`}>{s.agent}: {s.label}</option>)}</select></Field>
        <Field label="Instructions"><textarea className="field" rows={6} value={system} onChange={(e) => setSystem(e.target.value)} /></Field>
        <Field label="Message" hint="Write {{name}} to add a variable."><textarea className="field" rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy) { e.preventDefault(); send(); } }} /></Field>
        {names.map((n) => <Field key={n} label={n}><textarea className="field" rows={(vars[n] ?? "").length > 80 ? 4 : 1} value={vars[n] ?? ""} onChange={(e) => setVars({ ...vars, [n]: e.target.value })} /></Field>)}
        {error && <Note tone="bad">{error}</Note>}
        {saved && <Note tone="plain">{saved}</Note>}
        <div className="flex gap-2">
          {busy ? <Button className="flex-1" onClick={() => stop.current?.abort()}><Icon name="stop" />Stop</Button> : <button type="submit" className="btn btn-go flex-1" disabled={!prompt.trim()}><Icon name="play" />Send to {plural(cols.length, "model")}</button>}
          {from && <Button onClick={apply}>Save to agent</Button>}
        </div>
      </form>

      <div className="min-w-0 space-y-8">
        <div className={`grid gap-4 ${cols.length > 1 ? "md:grid-cols-2" : ""}`}>
          {cols.map((c, i) => (
            <section key={i} className="faceplate flex flex-col p-3" aria-label={modelById(c.model)?.name}>
              <div className="mb-2 flex items-center gap-2">
                <Led on={c.error ? "bad" : c.state === "done" ? "ok" : c.state === "idle" ? "off" : "run"} />
                <div className="min-w-0 flex-1"><ModelSelect label={`Model ${i + 1}`} value={c.model} configured={configured} onChange={(m) => !cols.some((x) => x.model === m) && setCols(cols.with(i, blank(m)))} /></div>
                {cols.length > 1 && <Button kind="bare" className="btn-icon" aria-label={`Remove ${modelById(c.model)?.name}`} disabled={busy} onClick={() => setCols(cols.filter((_, j) => j !== i))}><Icon name="close" /></Button>}
              </div>
              <div className={`screen min-h-52 flex-1 whitespace-pre-wrap break-words px-3 py-2.5 text-[12px] ${c.state === "streaming" || c.state === "waiting" ? "caret" : ""}`} aria-live="polite" aria-busy={c.state === "streaming"}>
                {c.error ? <span className="text-[#ff9a96]">{c.error}</span> : c.text || (c.state === "idle" ? <span className="text-screen-dim">Its answer appears here</span> : "")}
              </div>
              <dl className="mt-2.5 grid grid-cols-4 gap-2 text-[12px]">
                {([["First token", c.firstTokenMs && ms(c.firstTokenMs), best("firstTokenMs") === c.firstTokenMs], ["Total", c.ms && ms(c.ms), best("ms") === c.ms], ["Out", c.tokensOut && `${count(c.tokensOut)} tok`, false], ["Cost", c.state === "done" && !c.error && usd(c.usd), best("usd") === c.usd]] as const).map(([k, v, top]) => (
                  <div key={k}><dt className="text-ink-2">{k}</dt><dd className="mono flex items-center gap-1 !text-[11px]">{v || "–"}{!!v && top && <span className="font-sans text-[11px] font-semibold" title="Lowest of these models">▾ best</span>}</dd></div>
                ))}
              </dl>
            </section>
          ))}
          {cols.length < 4 && <button type="button" disabled={busy} className="min-h-24 border-2 border-dashed border-edge-2 text-sm font-semibold text-ink-2 hover:bg-plate hover:text-ink" onClick={() => { const next = ["anthropic/claude-sonnet-5-6", "openai/gpt-6.2-sol", "google/gemini-3.8-flash", "anthropic/claude-haiku-5-5", "sim/dry-run"].find((m) => !cols.some((c) => c.model === m))!; setCols([...cols, blank(next)]); }}>Add a model to compare</button>}
        </div>
        <section>
          <h2 className="wide mb-2 text-lg">Earlier takes</h2>
          {!takes.length ? <p className="text-sm text-ink-2">Every send is kept here, so you can go back to a version that worked.</p> : (
            <ul className="rule border-y border-edge">{takes.map((t) => (
              <li key={t.id}><button type="button" onClick={() => recall(t)} className="flex w-full items-baseline gap-4 px-1 py-2 text-left text-sm hover:bg-plate"><span className="min-w-0 flex-1 truncate">{t.prompt}</span><span className="hidden text-ink-2 sm:inline">{t.results.map((r) => modelById(r.model)?.name ?? r.model).join(", ")}</span><span className="whitespace-nowrap text-[13px] text-ink-2" suppressHydrationWarning>{ago(t.createdAt)}</span></button></li>
            ))}</ul>
          )}
        </section>
      </div>
    </div>
  );
}

type Fact = { id: string; content: string; conversationId: string | null; importance: number; pinned: boolean; uses: number; createdAt: string };

function Memory({ agents }: { agents: Props["agents"] }) {
  const [agent, setAgent] = useState(agents[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [hits, setHits] = useState<MemoryHit[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!agent) return;
    try { const r = await api<{ all: Fact[]; hits: MemoryHit[] }>("GET", `/api/studio/memories?agent=${agent}&q=${encodeURIComponent(q)}`); setFacts(r.all); setHits(r.hits); }
    catch (e) { setError(message(e)); }
  }, [agent, q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  const act = async (method: "POST" | "PATCH" | "DELETE", data: object) => { setError(null); try { await api(method, "/api/studio/memories", data); await load(); return true; } catch (e) { setError(message(e)); return false; } };
  if (!agents.length) return <p className="text-ink-2">Create an agent first. Memories belong to an agent.</p>;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
      <div className="faceplate space-y-4 p-4">
        <Field label="Agent"><select className="field" value={agent} onChange={(e) => { setAgent(e.target.value); setFacts(null); }}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Test a message" hint="Shows which shared facts this message would bring back, and why."><textarea className="field" rows={3} value={q} placeholder="Where do I ship to?" onChange={(e) => setQ(e.target.value)} /></Field>
        <form className="space-y-2 border-t border-edge pt-4" onSubmit={async (e) => { e.preventDefault(); if (draft.trim() && await act("POST", { agentId: agent, content: draft })) setDraft(""); }}>
          <Field label="Teach it a fact"><textarea className="field" rows={2} maxLength={500} value={draft} placeholder="Customers in Norway pay no import tax" onChange={(e) => setDraft(e.target.value)} /></Field>
          <button type="submit" className="btn w-full" disabled={!draft.trim()}><Icon name="plus" />Add fact</button>
        </form>
        {error && <Note tone="bad">{error}</Note>}
      </div>
      <div className="min-w-0 space-y-8">
        {q.trim() && (
          <section>
            <h2 className="wide mb-1 text-lg">It would recall</h2>
            <p className="mb-3 flex flex-wrap gap-x-4 text-[13px] text-ink-2">{PARTS.map(([k, label, color]) => <span key={k} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5" style={{ background: color }} />{label}</span>)}</p>
            {!hits.length ? <p className="text-sm text-ink-2">Nothing. No fact shares a word with this message.</p> : (
              <ol className="space-y-3">{hits.map((h) => (
                <li key={h.id} className="faceplate p-3">
                  <div className="flex items-baseline gap-3"><p className="flex-1 text-sm">{h.content}</p><span className="mono">{h.score.toFixed(2)}</span></div>
                  <div className="mt-2 flex h-2.5 overflow-hidden rounded-[1px] bg-screen" role="img" aria-label={PARTS.map(([k, label]) => `${label} ${(h.parts[k] * RECALL_WEIGHTS[k]).toFixed(2)}`).join(", ")}>{PARTS.map(([k, , color]) => <span key={k} style={{ width: `${h.parts[k] * RECALL_WEIGHTS[k] * 100}%`, background: color }} />)}</div>
                </li>
              ))}</ol>
            )}
          </section>
        )}
        <section>
          <h2 className="wide mb-2 text-lg">What it knows</h2>
          {!facts ? <p className="text-sm text-ink-2">Loading</p> : !facts.length ? <p className="text-sm text-ink-2">Nothing yet. Agents with a memory module that may write add facts here as they talk.</p> : (
            <ul className="rule border-y border-edge">{facts.map((f) => <FactRow key={f.id} fact={f} act={act} />)}</ul>
          )}
        </section>
      </div>
    </div>
  );
}
const PARTS = [["match", "Words in common", "var(--color-memory)"], ["importance", "Importance", "var(--color-tools)"], ["recency", "Recency", "var(--color-model)"]] as const;

function FactRow({ fact, act }: { fact: Fact; act: (method: "PATCH" | "DELETE", data: object) => Promise<boolean> }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <li className="flex items-center gap-2 py-2 text-sm">
      {text === null
        ? <button type="button" className="min-w-0 flex-1 text-left hover:underline" title="Edit" onClick={() => setText(fact.content)}>{fact.content}</button>
        : <form className="flex flex-1 gap-2" onSubmit={async (e) => { e.preventDefault(); if (!text.trim() || await act("PATCH", { id: fact.id, content: text })) setText(null); }}><input className="field" autoFocus aria-label="Fact" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setText(null)} /><button type="submit" className="btn">Save</button></form>}
      <span className="hidden whitespace-nowrap text-[13px] text-ink-2 sm:inline">{fact.conversationId ? "One conversation" : "Shared"}, recalled {plural(fact.uses, "time")}</span>
      <Button kind="bare" className={`btn-icon ${fact.pinned ? "!bg-memory !text-[#14171a]" : ""}`} aria-pressed={fact.pinned} aria-label="Always recall" title="Always recall" onClick={() => act("PATCH", { id: fact.id, pinned: !fact.pinned })}><Icon name="pin" /></Button>
      <Button kind="bare" className="btn-icon" aria-label={`Forget: ${fact.content.slice(0, 40)}`} onClick={() => act("DELETE", { id: fact.id })}><Icon name="trash" /></Button>
    </li>
  );
}
