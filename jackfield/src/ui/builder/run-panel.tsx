"use client";
import type { ApprovalRequest, Step } from "@/core/events";
import type { Flow } from "@/core/flow";
import { modelById } from "@/core/models";
import { useState } from "react";
import { Button, Field, Icon, Led, Note, Toggle, type LedState } from "../bits";
import { api, message } from "../client";
import { count, ms, plural, usd } from "../format";
import type { RunState } from "./use-run";

const STATUS: Record<string, { led: LedState; text: string }> = {
  queued: { led: "run", text: "Queued" }, running: { led: "run", text: "Running" }, waiting: { led: "wait", text: "Waiting for you" },
  done: { led: "ok", text: "Done" }, failed: { led: "bad", text: "Failed" }, cancelled: { led: "off", text: "Stopped" },
};

type Props = {
  run: RunState; flow: Flow; input: string; setInput: (v: string) => void; fresh: boolean; setFresh: (v: boolean) => void;
  starting: boolean; error: string | null; blocked: string | null; onStart: () => void; picked: string | null; onPick: (key: string | null) => void;
};

export function RunPanel({ run, flow, input, setInput, fresh, setFresh, starting, error, blocked, onStart, picked, onPick }: Props) {
  const { view, live, id } = run;
  const [stopError, setStopError] = useState<string | null>(null);
  const active = live && live.end === null;
  const step = view?.steps.find((s) => s.key === picked);
  const status = view && STATUS[view.status]!;
  return (
    <div className="space-y-5 p-4">
      <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); onStart(); }}>
        <Field label="Message"><textarea className="field" rows={4} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onStart(); } }} /></Field>
        <div className="flex items-center gap-2">
          {active
            ? <Button className="flex-1" onClick={() => api("POST", `/api/studio/runs/${id}/cancel`).then(() => setStopError(null), (e) => setStopError(message(e)))}><Icon name="stop" />Stop</Button>
            : <button type="submit" className="btn btn-go flex-1" disabled={starting || !!blocked || !input.trim()}><Icon name="play" />{starting ? "Starting" : "Run"}</button>}
        </div>
        <Toggle label="Start a new conversation" hint="Off: it remembers the previous run." checked={fresh} onChange={setFresh} />
      </form>
      {blocked && <Note tone="warn">{blocked}</Note>}
      {(error ?? stopError) && <Note tone="bad">{error ?? stopError}</Note>}
      {run.lost && active && <Note tone="warn">Lost the connection. The run carries on, and this page catches up when it is back.</Note>}

      {view && status && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-edge py-2 text-sm">
            <span className="flex items-center gap-2 font-semibold"><Led on={status.led} />{status.text}</span>
            <span className="mono" title="Tokens in and out">{count(view.tokensIn)} in, {count(view.tokensOut)} out</span>
            <span className="mono">{usd(view.usd)}</span>
          </div>
          {view.approvals.map((a) => <Ask key={a.id} runId={id!} ask={a} flow={flow} />)}
          {step ? <StepDetail step={step} onClose={() => onPick(null)} /> : (
            <>
              {view.output !== null && <section><h3 className="mb-1.5 text-[13px] font-semibold">Answer</h3><div className="screen max-h-96 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-[12px]">{view.output || "The run ended without reaching an output."}</div></section>}
              {view.error && <Note tone="bad">{view.error}</Note>}
              <Steps steps={view.steps} onPick={onPick} />
            </>
          )}
        </>
      )}
      {!view && <p className="text-sm text-ink-2">Runs the patch as it is on the canvas. Watch the cables light up, then drag the timeline to replay it.</p>}
    </div>
  );
}

/** A run stopped to ask a person something. */
export function Ask({ runId, ask, flow }: { runId: string; ask: ApprovalRequest; flow: Flow }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const answer = async (approve: boolean) => {
    setState({ busy: true, error: null });
    try { await api("POST", `/api/studio/runs/${runId}/approvals`, { id: ask.id, approve, note }); }
    catch (e) { setState({ busy: false, error: message(e) }); }
  };
  return (
    <section className="border-2 border-tools bg-plate-hi p-3" aria-label="Approval needed">
      <h3 className="font-semibold">{ask.kind === "tool" ? <>{flow.nodes.find((n) => n.id === ask.node)?.label ?? ask.node} wants to call <code className="mono">{ask.title}</code></> : ask.title}</h3>
      {ask.args
        ? <dl className="screen my-2 grid grid-cols-[auto_1fr] gap-x-4 px-3 py-2">{Object.entries(ask.args).map(([k, v]) => <div key={k} className="contents"><dt className="text-screen-dim">{k}</dt><dd className="break-words">{typeof v === "string" ? v : JSON.stringify(v)}</dd></div>)}</dl>
        : ask.detail && <div className="screen my-2 max-h-40 overflow-y-auto whitespace-pre-wrap px-3 py-2">{ask.detail}</div>}
      <input className="field mb-2" placeholder="Add a note (optional)" aria-label="Note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2">
        <Button kind="go" className="flex-1" disabled={state.busy} onClick={() => answer(true)}><Icon name="check" />Approve</Button>
        <Button className="flex-1" disabled={state.busy} onClick={() => answer(false)}><Icon name="close" />Reject</Button>
      </div>
      {state.error && <p role="alert" className="mt-2 text-sm">{state.error}</p>}
    </section>
  );
}

const KIND: Record<Step["kind"], string> = { model: "bg-model", tool: "bg-tools", memory: "bg-memory", gate: "bg-flow" };
const nameOf = (s: Step) => modelById(s.title)?.name ?? s.title;
const lasted = (s: Step) => (s.end === null ? "" : s.end === s.start ? "" : ms(s.end - s.start));

const skipped = (s: Step) => s.detail.find((d) => d.type === "model.routed")?.ranking.find((r) => !r.ok)?.name;

function Steps({ steps, onPick }: { steps: Step[]; onPick: (key: string) => void }) {
  if (!steps.length) return null;
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] font-semibold">{plural(steps.length, "step")}</h3>
      <ol className="rule border-y border-edge">{steps.map((s) => (
        <li key={s.key}><button type="button" onClick={() => onPick(s.key)} className="flex w-full items-center gap-2.5 px-1 py-1.5 text-left text-sm hover:bg-plate-hi">
          <i className={`h-3 w-3 flex-none rounded-[2px] ${s.status === "failed" ? "bg-bad" : KIND[s.kind]}`} />
          <span className="min-w-0 flex-1 truncate">{nameOf(s)}{s.status === "failed" ? ", failed" : s.detail.some((d) => d.type === "model.failed") && <span className="text-ink-2"> after a failover</span>}{skipped(s) && <span className="text-ink-2">, {skipped(s)} was skipped</span>}</span>
          <span className="mono text-ink-2">{s.end === null ? "…" : lasted(s)}</span>
        </button></li>
      ))}</ol>
    </section>
  );
}

const Block = ({ title, children }: { title: string; children: string }) => (
  <section><h4 className="mb-1 text-[13px] font-semibold">{title}</h4><pre className="screen max-h-72 overflow-auto whitespace-pre-wrap break-words px-3 py-2">{children}</pre></section>
);
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };

export function StepDetail({ step, onClose }: { step: Step; onClose: () => void }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2"><i className={`h-3 w-3 rounded-[2px] ${KIND[step.kind]}`} /><h3 className="min-w-0 flex-1 truncate font-semibold">{nameOf(step)}</h3><span className="mono">{lasted(step)}</span><Button kind="bare" onClick={onClose}>All steps</Button></div>
      {step.detail.map((d, i) => {
        switch (d.type) {
          case "model.routed": return (
            <div key={i}>
              <h4 className="mb-1 text-[13px] font-semibold">Why this model</h4>
              <ol className="rule border-y border-edge text-sm">{d.ranking.map((r, j) => <li key={r.model} className={`flex gap-2.5 py-1.5 ${r.ok ? "" : "opacity-60"}`}><span className="mono w-4">{j + 1}</span><span className="flex-1">{r.name}</span><span className="text-right text-[13px] text-ink-2">{r.why}</span></li>)}</ol>
            </div>
          );
          case "model.failed": return <Note key={i} tone="bad">{modelById(d.model)?.name ?? d.model}: {d.error}{d.next && `. Moved on to ${modelById(d.next)?.name ?? d.next}`}</Note>;
          case "model.finished": return (
            <div key={i} className="space-y-3">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                {[["First token", ms(d.firstTokenMs)], ["Total", ms(d.ms)], ["Tokens in", count(d.tokensIn)], ["Tokens out", count(d.tokensOut)], ["Cost", usd(d.usd)]].map(([k, v]) => <div key={k} className="flex justify-between border-b border-edge pb-1"><dt className="text-ink-2">{k}</dt><dd className="mono">{v}</dd></div>)}
              </dl>
              {d.text ? <Block title="What it said">{d.text}</Block> : <p className="text-sm text-ink-2">It called tools and said nothing.</p>}
            </div>
          );
          case "tool.started": return <Block key={i} title={`Arguments, sent to ${d.source}`}>{JSON.stringify(d.args, null, 2)}</Block>;
          case "tool.finished": return (
            <div key={i} className="space-y-3">
              <Stages stages={d.stages} ok={d.ok} />
              <Block title={d.ok ? "Result" : "Error the model saw"}>{pretty(d.result)}</Block>
            </div>
          );
          case "memory.recalled": return (
            <div key={i}><h4 className="mb-1 text-[13px] font-semibold">Recalled for “{d.query.slice(0, 80)}”</h4>
              {d.hits.length ? <ul className="rule border-y border-edge">{d.hits.map((h) => <li key={h.id} className="py-2 text-sm">{h.content}<span className="mono block text-ink-2">score {h.score.toFixed(2)}</span></li>)}</ul> : <p className="text-sm text-ink-2">Nothing relevant.</p>}
            </div>
          );
          case "node.finished": return <Block key={i} title="Passed on">{d.text}</Block>;
        }
      })}
    </section>
  );
}

const STAGE: Record<string, string> = { validate: "Validate", approve: "Approve", journal: "Journal", limit: "Rate limit", execute: "Execute", clip: "Clip" };
function Stages({ stages, ok }: { stages: { name: string; ms: number; note?: string }[]; ok: boolean }) {
  return (
    <section><h4 className="mb-1 text-[13px] font-semibold">Stages it went through</h4>
      <ol className="rule border-y border-edge text-sm">{stages.map((s, i) => (
        <li key={s.name} className="flex items-center gap-2.5 py-1"><Led on={!ok && i === stages.length - 1 ? "bad" : "ok"} /><span className="w-20">{STAGE[s.name] ?? s.name}</span><span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{s.note}</span><span className="mono">{s.ms} ms</span></li>
      ))}</ol>
    </section>
  );
}
