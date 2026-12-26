"use client";
import type { Step } from "@/core/events";
import type { Flow } from "@/core/flow";
import { modelById } from "@/core/models";
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../bits";
import { SIGNAL } from "../patch";
import { ms } from "../format";
import type { RunState } from "./use-run";

const COLOR: Record<Step["kind"], string> = { model: SIGNAL.model.color, tool: SIGNAL.tools.color, memory: SIGNAL.memory.color, gate: SIGNAL.flow.color };

/** A model step that failed over shows how long each failed attempt took, in red. */
function paint(s: Step, from: number, to: number, toT: (at: number) => number) {
  if (s.status === "failed") return "var(--color-bad)";
  const switched = s.detail.findLast((d) => d.type === "model.failed");
  if (!switched) return COLOR[s.kind];
  const cut = Math.max(12, (100 * (toT(switched.at) - from)) / Math.max(1, to - from));
  return `linear-gradient(90deg, var(--color-bad) ${cut}%, ${COLOR[s.kind]} ${cut}%)`;
}

/** Every step of a run on one time axis, one lane per module. Drag the playhead to replay it:
 *  the canvas, the answer and this chart all fold the same events up to that moment. */
export function Timeline({ run, flow, picked, onPick, onResize }: { run: RunState; flow: Flow; picked: string | null; onPick: (key: string) => void; onResize: () => void }) {
  const { live, view, time, cursor, setCursor } = run;
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const moving = live !== null && live.end === null && live.status === "running";
  const at = useRef(0);

  // While a run is live the axis keeps growing between events.
  useEffect(() => {
    if (!moving) { setNow(0); return; }
    const from = performance.now();
    const timer = setInterval(() => setNow(performance.now() - from), 80);
    return () => clearInterval(timer);
  }, [moving, time.length]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (t: number) => {
      at.current += t - last;
      last = t;
      if (at.current >= time.length) { setPlaying(false); setCursor(null); return; }
      setCursor(at.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, time.length, setCursor]);

  const open = !!live?.start;
  useEffect(() => { onResize(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!live || !live.start) return null;
  const length = Math.max(400, time.length + (moving ? now : 0));
  const lanes = [...new Set(live.steps.map((s) => s.node))];
  const x = (t: number) => `${(100 * t) / length}%`;
  const shown = view ?? live;
  const head = cursor ?? length;

  return (
    <section aria-label="Run timeline" className="flex max-h-56 flex-col border-t border-edge bg-plate">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-edge px-3 py-1.5 text-[13px]">
        <Button kind="bare" className="btn-icon" disabled={live.end === null} aria-label={playing ? "Pause replay" : "Replay this run"} onClick={() => { if (!playing) at.current = cursor === null || cursor >= time.length ? 0 : cursor; setPlaying(!playing); }}><Icon name={playing ? "stop" : "play"} /></Button>
        <span className="mono w-28">{ms(head)}{cursor !== null && ` / ${ms(time.length)}`}</span>
        <span className="flex gap-3 text-ink-2">{(["model", "tool", "memory", "gate"] as const).map((k) => <span key={k} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[2px]" style={{ background: COLOR[k] }} />{{ model: "Model", tool: "Tool", memory: "Memory", gate: "Decision" }[k]}</span>)}</span>
        {cursor !== null && !playing && <Button kind="bare" className="ml-auto" onClick={() => setCursor(null)}>{live.end === null ? "Back to live" : "Show the end"}</Button>}
      </div>
      <div className="relative overflow-y-auto">
        {lanes.map((lane) => {
          // Steps that overlap in time inside one lane, such as parallel tool calls, stack in rows.
          const rows: number[] = [];
          const steps = live.steps.filter((s) => s.node === lane).map((s) => {
            const from = time.toT(s.start), to = s.end === null ? length : time.toT(s.end);
            let row = rows.findIndex((end) => end <= from + 1);
            if (row < 0) row = rows.length;
            rows[row] = Math.max(to, from + length * 0.01);
            return { s, from, to, row };
          });
          return (
            <div key={lane} className="flex border-b border-edge last:border-0">
              <div className="w-32 flex-none truncate px-3 py-1.5 text-[13px] font-medium sm:w-40">{flow.nodes.find((n) => n.id === lane)?.label ?? lane}</div>
              <div className="relative flex-1 bg-plate-2" style={{ height: rows.length * 24 + 6 }}>
                {steps.map(({ s, from, to, row }) => (
                  <button key={s.key} type="button" onClick={() => onPick(s.key)} aria-pressed={picked === s.key}
                    title={`${modelById(s.title)?.name ?? s.title}, ${ms(to - from)}`}
                    className={`absolute h-[20px] overflow-hidden rounded-[2px] border border-black/40 text-left text-[11px] font-semibold leading-[18px] text-[#14171a] ${picked === s.key ? "z-10 outline-2 outline-offset-1 outline-ink" : ""}`}
                    style={{ left: x(from), width: `max(9px, ${x(to - from)})`, top: row * 24 + 5, background: paint(s, from, to, time.toT), color: s.status === "failed" || s.kind === "model" ? "#fff" : undefined, opacity: from > head ? 0.25 : 1 }}>
                    <span className="block truncate px-1.5">{modelById(s.title)?.name ?? s.title}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        <div className="pointer-events-none absolute inset-y-0 left-32 right-0 sm:left-40"><div className="absolute inset-y-0 z-20 w-0.5 bg-ink" style={{ left: `min(${x(head)}, calc(100% - 2px))` }} /></div>
      </div>
      <div className="flex border-t border-edge"><div className="w-32 flex-none sm:w-40" />
        <input type="range" aria-label="Replay position" aria-valuetext={ms(head)} disabled={live.end === null} className="playhead h-6 flex-1" min={0} max={Math.round(length)} value={Math.round(head)}
          onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }} />
      </div>
      <span className="sr-only" aria-live="polite">{shown.status}</span>
    </section>
  );
}
