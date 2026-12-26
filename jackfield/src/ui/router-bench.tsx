"use client";
import { STRATEGIES, type Strategy } from "@/core/flow";
import { estimateTokens, modelById, PROVIDERS, type Provider } from "@/core/models";
import { difficulty, rank, type Health } from "@/core/routing";
import { useMemo, useState } from "react";
import { Choice, Field, JackArt, Led } from "./bits";
import { Cable } from "./cable";
import { usd } from "./format";
import { useJacks } from "./use-jacks";

const NAMES: Record<Strategy, string> = { priority: "In order", cheapest: "Cheapest", fastest: "Fastest", adaptive: "By difficulty" };

/** The real routing function, run in the browser. Change the strategy or take a model down and the
 *  cable moves to whichever model an agent would use. */
export function RouterBench({ models, latency, configured, sample }: { models: string[]; latency: Record<string, number | null>; configured?: Record<Provider, boolean>; sample: string }) {
  const [strategy, setStrategy] = useState<Strategy>("priority");
  const [text, setText] = useState(sample);
  const [down, setDown] = useState<string[]>([]);
  const { box, at } = useJacks();
  const hard = useMemo(() => difficulty(text, 0), [text]);
  const order = rank(models.map((m) => modelById(m)!), {
    strategy, difficulty: hard, promptTokens: estimateTokens(text),
    configured: (m) => configured?.[m.provider] ?? true,
    health: (id): Health => ({ state: down.includes(id) ? "open" : "closed", fails: down.includes(id) ? 3 : 0, firstTokenMs: latency[id] ?? null }),
  });
  const pick = order[0]?.ok ? order[0] : null;
  const a = at.agent, b = pick && at[pick.model];

  return (
    <div ref={box} className="relative grid gap-x-24 gap-y-6 md:grid-cols-[minmax(0,340px)_1fr]">
      <div className="faceplate self-start p-4 shadow-(--drop)">
        <div className="mb-3 flex items-center gap-3"><h3 className="wide flex-1 text-[15px]">Agent</h3><span data-jack="agent" className="jack"><JackArt signal="model" /></span></div>
        <div className="space-y-4">
          <Field label="Message"><textarea className="field" rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <div className="flex items-center gap-3 text-[13px]"><span className="font-semibold">Difficulty</span><span className="screen h-3 flex-1 overflow-hidden !rounded-[1px]"><span className="block h-full bg-flow transition-[width] duration-300" style={{ width: `${hard * 100}%` }} /></span><output className="mono">{hard.toFixed(2)}</output></div>
          <div><Choice name="Strategy" value={strategy} onChange={setStrategy} options={(Object.keys(STRATEGIES) as Strategy[]).map((s) => ({ value: s, label: NAMES[s] }))} /><p className="mt-2 text-[13px] text-ink-2">{STRATEGIES[strategy]}.</p></div>
        </div>
      </div>
      <ul className="space-y-2.5" aria-label="Models plugged into this agent">
        {models.map((id) => {
          const m = modelById(id)!;
          const place = order.findIndex((r) => r.model === id);
          const r = order[place]!;
          const off = down.includes(id);
          return (
            <li key={id} className={`faceplate flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 pl-3 pr-4 shadow-(--drop) ${r.ok ? "" : "brightness-90"}`}>
              <span data-jack={id} className="jack"><JackArt signal="model" /></span>
              <span className="mono w-4 text-center text-[13px]" title="Place in line">{r.ok ? place + 1 : "–"}</span>
              <span className="min-w-36 flex-1"><span className="block text-[15px] font-semibold leading-tight">{m.name}</span><span className="block text-[13px] text-ink-2">{PROVIDERS[m.provider].name}{m.usd.in ? `, ${usd(m.usd.in)} in, ${usd(m.usd.out)} out` : ", free"}</span></span>
              <span className="flex w-full items-center justify-between gap-3 pl-[34px] text-[13px] sm:w-auto sm:pl-0"><span className="flex items-center gap-2"><Led on={!r.ok ? "bad" : place === 0 ? "ok" : "off"} />{r.why}</span>
              <button type="button" aria-pressed={off} className="btn !min-h-7 !px-2.5 !text-[13px]" onClick={() => setDown(off ? down.filter((x) => x !== id) : [...down, id])}>{off ? "Bring back" : "Take down"}</button></span>
            </li>
          );
        })}
      </ul>
      <svg className="pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible md:block" aria-hidden="true">
        {a && b && <Cable a={{ ...a, dx: 1, dy: 0 }} b={{ ...b, dx: -1, dy: 0 }} signal="model" />}
      </svg>
      <p className="sr-only" aria-live="polite">{pick ? `${pick.name} answers` : "Every model is unavailable"}</p>
    </div>
  );
}
