"use client";
import "@xyflow/react/dist/base.css";
import type { Flow, Kind } from "@/core/flow";
import type { Provider } from "@/core/models";
import { hasErrors, validate } from "@/core/validate";
import type { StudioAgent } from "@/server/agents";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Button, Icon, JackArt, Led } from "../bits";
import { api, message } from "../client";
import { KIND_NAME, RackContext } from "../modules";
import { ThemeToggle } from "../theme";
import type { StudioTool } from "../types";
import { Canvas, FIT } from "./canvas";
import { DeployPanel, type Version } from "./deploy-panel";
import { Inspector } from "./inspector";
import { newNode } from "./palette";
import { Ask, RunPanel } from "./run-panel";
import { Timeline } from "./timeline";
import { useFlow } from "./use-flow";
import { useRun } from "./use-run";

const TRAY: { kind: Kind; signal: "flow" | "model" | "tools" | "memory" }[] = [
  { kind: "agent", signal: "flow" }, { kind: "router", signal: "flow" }, { kind: "approval", signal: "flow" }, { kind: "input", signal: "flow" }, { kind: "output", signal: "flow" },
  { kind: "model", signal: "model" }, { kind: "tools", signal: "tools" }, { kind: "memory", signal: "memory" },
];
/** What a patch does, without where its modules sit. */
const wiring = (f: Flow) => JSON.stringify({ ...f, nodes: f.nodes.map(({ position: _, ...n }) => n) });
type Tab = "module" | "run" | "deploy";
type Props = { agent: StudioAgent; versions: Version[]; configured: Record<Provider, boolean>; past: { id: string; flow: Flow; input: string } | null };

export function Builder(props: Props) {
  return <ReactFlowProvider><Bench {...props} /></ReactFlowProvider>;
}

function Bench({ agent: first, versions: firstVersions, configured, past }: Props) {
  const doc = useFlow(first);
  const [agent, setAgent] = useState(first);
  const [versions, setVersions] = useState(firstVersions);
  const [tab, setTab] = useState<Tab>(past ? "run" : "module");
  const [selected, setSelected] = useState<string | null>(null);
  const [tools, setTools] = useState<StudioTool[] | null>(null);
  const [input, setInput] = useState(past?.input ?? "");
  const [touched, setTouched] = useState(!!past);
  const [fresh, setFresh] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const run = useRun(past?.id ?? null);
  /* An old run is shown on the patch it used, if the draft has changed since. */
  const [old, setOld] = useState<Flow | null>(past && wiring(past.flow) !== wiring(first.draft) ? past.flow : null);
  const [notice, setNotice] = useState<string | null>(null);
  const { fitView, getViewport, screenToFlowPosition } = useReactFlow();

  const showingRun = old !== null;
  const flow = old ?? doc.flow;
  const issues = useMemo(() => validate(doc.flow), [doc.flow]);
  const blocked = hasErrors(issues) ? "Fix the errors on the Module tab first." : null;
  const node = flow.nodes.find((n) => n.id === selected);
  const sample = doc.flow.nodes.find((n) => n.kind === "input")?.config.sample ?? "";
  const text = touched ? input : sample;

  useEffect(() => { api<StudioTool[]>("GET", "/api/studio/tools").then(setTools, (e) => setError(message(e))); }, []);

  const start = async () => {
    if (starting || blocked || !text.trim() || (run.live && run.live.end === null)) return;
    setTab("run"); setPicked(null); setStarting(true); setError(null); setOld(null); setNotice(null);
    try { await doc.flush(); await run.start(agent.id, text, fresh); }
    catch (e) { setError(message(e)); }
    setStarting(false);
  };
  /* Waits for the canvas to be laid out at its new size. */
  const refit = () => { requestAnimationFrame(() => requestAnimationFrame(() => fitView({ ...FIT, duration: 200 }))); };
  const close = () => { run.open(null); setOld(null); setPicked(null); setNotice(null); history.replaceState(null, "", location.pathname); };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || (e.target as Element).closest("input, textarea, select")) return;
      if (e.key === "z") { e.preventDefault(); if (e.shiftKey) doc.redo(); else doc.undo(); }
      if (e.key === "y") { e.preventDefault(); doc.redo(); }
      if (e.key === "Enter") { e.preventDefault(); start(); }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });

  const addModule = (kind: Kind) => {
    const pane = document.querySelector(".react-flow")!.getBoundingClientRect();
    const at = screenToFlowPosition({ x: pane.x + pane.width / 2 - 110 * getViewport().zoom, y: pane.y + pane.height / 2 - 60 });
    doc.editFlow((f) => {
      const p = { ...at };
      while (f.nodes.some((n) => Math.abs(n.position.x - p.x) < 20 && Math.abs(n.position.y - p.y) < 20)) { p.x += 28; p.y += 28; }
      const n = newNode(f, kind, p);
      setSelected(n.id); setTab("module");
      return { ...f, nodes: [...f.nodes, n] };
    });
  };

  const saveText = doc.save.status === "failed" ? "Not saved" : doc.save.status === "saving" ? "Saving" : "Saved";
  const rack = useMemo(() => ({ flow, view: run.view, issues: showingRun ? [] : issues, configured }), [flow, run.view, issues, configured, showingRun]);
  const asks = run.cursor === null ? run.view?.approvals ?? [] : [];

  return (
    <RackContext value={rack}>
      <div className="flex min-h-dvh flex-col lg:h-dvh">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-edge bg-plate px-3 py-2">
          <Link href="/studio" className="btn btn-bare" aria-label="All agents"><JackArt signal="flow" size={18} /><span className="hidden sm:inline">Agents</span></Link>
          <h1 className="wide min-w-0 truncate text-[17px]">{doc.name}</h1>
          <span className="flex items-center gap-1.5 text-[13px] text-ink-2" role="status"><Led on={doc.save.status === "failed" ? "bad" : doc.save.status === "saving" ? "wait" : "ok"} />{saveText}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <Button kind="bare" className="btn-icon" aria-label="Undo" disabled={!doc.canUndo || showingRun} onClick={doc.undo}><Icon name="undo" /></Button>
            <Button kind="bare" className="btn-icon" aria-label="Redo" disabled={!doc.canRedo || showingRun} onClick={doc.redo}><Icon name="redo" /></Button>
            <ThemeToggle />
            <Button onClick={() => setTab("deploy")}>{agent.liveVersion ? <><Led on="ok" />v{agent.liveVersion} live</> : "Deploy"}</Button>
            <Button kind="go" disabled={starting || !!blocked || !text.trim() || !!(run.live && run.live.end === null)} title={blocked ?? "Ctrl or Cmd + Enter"} onClick={start}><Icon name="play" />Run</Button>
          </div>
        </header>
        {doc.save.status === "failed" && (
          <div role="alert" className="flex items-center gap-3 border-b border-edge bg-bad px-4 py-2 text-sm font-medium text-white">{doc.save.error}
            <Button className="ml-auto" onClick={() => (doc.save.status === "failed" && doc.save.conflict ? location.reload() : doc.flush().catch(() => {}))}>{doc.save.conflict ? "Reload" : "Try again"}</Button></div>
        )}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <nav aria-label="Modules" className="flex flex-none gap-1 overflow-x-auto border-b border-edge bg-plate-2 p-1.5 lg:w-[86px] lg:flex-col lg:border-b-0 lg:border-r">
            {TRAY.map(({ kind, signal }) => (
              <button key={kind} type="button" draggable={!showingRun} disabled={showingRun} onDragStart={(e) => { e.dataTransfer.setData("application/jackfield", kind); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => addModule(kind)}
                className="faceplate flex flex-none cursor-grab flex-col items-center gap-1 px-2 py-2 text-[12px] font-semibold hover:brightness-105 disabled:opacity-50" aria-label={`Add ${KIND_NAME[kind]}`}>
                <JackArt signal={signal} size={18} />{KIND_NAME[kind]}
              </button>
            ))}
          </nav>
          <main className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
            <div className="relative h-[52dvh] lg:h-auto lg:min-h-[300px] lg:flex-1">
              <Canvas flow={flow} selected={selected} locked={showingRun} onSelect={(id) => { setSelected(id); if (id && tab !== "run") setTab("module"); }} onEdit={doc.editFlow} />
              {run.id && (
                <div className="faceplate absolute left-3 top-3 flex items-center gap-2 py-1 pl-3 pr-1 text-[13px]">
                  {showingRun ? "The patch as it was for this run" : run.cursor !== null ? "Replaying" : run.live && run.live.end === null ? "Live run" : "Showing the last run"}
                  <Button kind="bare" disabled={!!run.live && run.live.end === null} onClick={close}>{showingRun ? "Back to editing" : "Clear"}</Button>
                </div>
              )}
              {!run.id && notice && <div role="status" className="faceplate absolute left-3 top-3 flex items-center gap-2 py-1 pl-3 pr-1 text-[13px]">{notice}<Button kind="bare" aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" size={14} /></Button></div>}
              {/* On a wide screen the run panel already shows these. */}
              {asks.length > 0 && <div className={`${tab === "run" ? "lg:hidden" : ""} absolute bottom-3 right-3 w-80 max-w-[calc(100%-1.5rem)] space-y-2`}>{asks.map((a) => <Ask key={a.id} runId={run.id!} ask={a} flow={flow} />)}</div>}
            </div>
            <Timeline run={run} flow={flow} picked={picked} onPick={(k) => { setPicked(k); setTab("run"); }} onResize={refit} />
          </main>
          <aside className="flex flex-none flex-col border-t border-edge bg-plate lg:w-[348px] lg:border-l lg:border-t-0">
            <div role="tablist" aria-label="Panel" className="flex border-b border-edge" onKeyDown={(e) => {
              const order: Tab[] = ["module", "run", "deploy"];
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? 2 : 0;
              if (step) { const next = order[(order.indexOf(tab) + step) % 3]!; setTab(next); document.getElementById(`tab-${next}`)?.focus(); }
            }}>
              {(["module", "run", "deploy"] as const).map((t) => (
                <button key={t} id={`tab-${t}`} type="button" role="tab" aria-selected={tab === t} aria-controls="panel" tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}
                  className={`wide flex-1 border-b-[3px] py-2.5 text-[13px] ${tab === t ? "border-flow" : "border-transparent text-ink-2 hover:text-ink"}`}>
                  {{ module: "Module", run: "Run", deploy: "Deploy" }[t]}{t === "module" && issues.length > 0 && <span className="mono ml-1.5 rounded-[2px] bg-ink px-1 py-0.5 text-plate">{issues.length}</span>}
                </button>
              ))}
            </div>
            <div id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto">
              {tab === "module" && (showingRun
                ? <div className="p-4 text-sm text-ink-2">You are looking at a finished run. Go back to editing to change the patch.</div>
                : <Inspector flow={doc.flow} node={node} issues={issues} configured={configured} tools={tools} name={doc.name} description={doc.description} onMeta={(m) => doc.edit((d) => ({ ...d, ...m }), Object.keys(m)[0])} onEdit={doc.editFlow} onSelect={setSelected} />)}
              {tab === "run" && <RunPanel run={run} flow={flow} input={text} setInput={(v) => { setTouched(true); setInput(v); }} fresh={fresh} setFresh={setFresh} starting={starting} error={error} blocked={blocked} onStart={start} picked={picked} onPick={setPicked} />}
              {tab === "deploy" && <DeployPanel agent={agent} setAgent={setAgent} versions={versions} setVersions={setVersions} flow={doc.flow} tools={tools} blocked={blocked} flush={doc.flush} onLoad={(f, n) => { doc.editFlow(() => f); close(); setSelected(null); setNotice(`Version ${n} is on the canvas. Undo brings your draft back`); }} />}
            </div>
          </aside>
        </div>
      </div>
    </RackContext>
  );
}
