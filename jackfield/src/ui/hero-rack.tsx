"use client";
import { costOf, modelById, PROVIDERS } from "@/core/models";
import { useRef, useState, type PointerEvent } from "react";
import { JackArt, Led, Screws } from "./bits";
import { Cable } from "./cable";
import { count, usd } from "./format";
import type { End } from "./patch";
import { useJacks } from "./use-jacks";

const MODELS = ["anthropic/claude-opus-5-6", "openai/gpt-6.2-sol", "google/gemini-3.8-flash", "anthropic/claude-haiku-5-5"].map((id) => modelById(id)!);
const LOAD = { runs: 10_000, in: 6_000, out: 800 };
const down = (p: { x: number; y: number }): End => ({ ...p, dx: 0, dy: 1 });

const Rail = () => (
  <div aria-hidden="true" className="h-5 rounded-[2px] border border-black/50 bg-[linear-gradient(180deg,#aeb6ba,#7d878c_55%,#959ea3)] [background-size:auto]">
    <div className="h-full bg-[radial-gradient(circle_at_center,#15181a_0_3.2px,transparent_3.7px)] [background-size:26px_100%]" />
  </div>
);

/** The pitch, as an instrument: move the blue cable and the same agent runs on another model. */
export function HeroRack() {
  const [model, setModel] = useState(MODELS[0]!);
  const [hand, setHand] = useState<{ x: number; y: number } | null>(null);
  const { box, at } = useJacks();
  const overlay = useRef<SVGSVGElement>(null);
  const cost = costOf(model, { in: LOAD.in, out: LOAD.out, cached: 0 }) * LOAD.runs;

  const point = (e: PointerEvent) => { const o = overlay.current!.getBoundingClientRect(); return { x: e.clientX - o.x, y: e.clientY - o.y }; };
  const nearest = (p: { x: number; y: number }) => MODELS.map((m) => ({ m, d: Math.hypot(at[m.id]!.x - p.x, at[m.id]!.y - p.y) })).sort((a, b) => a.d - b.d)[0]!;
  const drop = (e: PointerEvent) => { if (!hand) return; const n = nearest(point(e)); if (n.d < 90) setModel(n.m); setHand(null); };
  const target = hand ?? at[model.id];
  // On a phone the models sit under the agent, so the cable enters them from above.
  const below = !!at["agent-model"] && !!at[model.id] && at[model.id]!.y > at["agent-model"].y + 20;

  return (
    <div ref={box} className="relative">
      <Rail />
      <div className="grid grid-cols-4 gap-1 md:grid-cols-[104px_104px_minmax(270px,1.6fr)_repeat(4,minmax(0,1fr))]">
        {([["tools", "Tools", "MCP"], ["memory", "Memory", "Postgres"]] as const).map(([signal, label, sub]) => (
          <div key={signal} className="faceplate hidden flex-col items-center px-2 pb-6 pt-7 shadow-(--drop) md:flex">
            <Screws />
            <span className="wide text-[14px]">{label}</span><span className="text-[12px] text-ink-2">{sub}</span>
            <span data-jack={signal} className="jack mt-auto scale-125"><JackArt signal={signal} /></span>
          </div>
        ))}
        <div className="faceplate col-span-4 flex flex-col px-4 pb-6 pt-6 shadow-(--drop) md:col-span-1">
          <Screws />
          <div className="mb-3 flex items-center gap-2"><Led on="ok" /><span className="wide text-[16px]">Support agent</span></div>
          <dl className="screen px-3 py-2.5 !text-[12px]" aria-live="polite">
            <div className="truncate"><dt className="inline text-screen-dim">runs on </dt><dd className="inline">{model.name}</dd></div>
            <div><dt className="inline text-screen-dim">context </dt><dd className="inline">{count(model.context)} tokens</dd></div>
            <div className="mt-1 flex items-baseline gap-2 border-t border-white/15 pt-1.5"><dd className="order-first text-[26px] leading-none text-white">${Math.round(cost)}</dd><dt className="text-screen-dim">per {LOAD.runs.toLocaleString("en-US")} runs</dt></div>
          </dl>
          <p className="mb-5 mt-2 text-[12px] text-ink-2">At list price, with {count(LOAD.in)} tokens in and {LOAD.out} out per run.</p>
          <div className="mt-auto flex justify-around">
            {(["tools", "memory", "model"] as const).map((s) => (
              <div key={s} className={`flex-col items-center gap-1.5 text-[12px] font-medium ${s === "model" ? "flex" : "hidden md:flex"}`}>{{ tools: "Tools", memory: "Memory", model: "Model" }[s]}<span data-jack={`agent-${s}`} className="jack scale-125"><JackArt signal={s} /></span></div>
            ))}
          </div>
        </div>
        <fieldset className="contents">
          <legend className="sr-only">Model the agent runs on</legend>
          {MODELS.map((m) => (
            <label key={m.id} className={`faceplate flex min-h-52 flex-col items-center px-1.5 pb-6 pt-7 text-center shadow-(--drop) hover:brightness-105 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-white md:min-h-72 ${hand && nearest(hand).m === m && nearest(hand).d < 90 ? "brightness-110" : ""}`}>
              <Screws />
              <input type="radio" name="hero-model" className="sr-only" checked={m === model} onChange={() => setModel(m)} />
              <span className="wide text-[12.5px] leading-tight sm:text-[14px]">{m.name}</span>
              <span className="mt-1 text-[12px] text-ink-2">{PROVIDERS[m.provider].name}</span>
              <span className="mono mt-4 leading-relaxed">{usd(m.usd.in)}<br />{usd(m.usd.out)}</span>
              <span className="mt-1 text-[11px] leading-tight text-ink-2">in, out<br />per M</span>
              <span data-jack={m.id} className="jack order-first mb-4 scale-125 md:order-none md:mb-0 md:mt-auto"><JackArt signal="model" /></span>
            </label>
          ))}
        </fieldset>
      </div>
      <Rail />
      <svg ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {at["agent-tools"] && at.tools && at.tools.x > 0 && <g className="hidden md:block"><Cable a={down(at.tools)} b={down(at["agent-tools"])} signal="tools" /><Cable a={down(at.memory!)} b={down(at["agent-memory"]!)} signal="memory" /></g>}
        {at["agent-model"] && target && (
          <>
            <Cable a={down(at["agent-model"])} b={{ ...target, dx: 0, dy: hand ? 0 : below ? -1 : 1 }} signal="model" busy={!hand} loose={!!hand} />
            <circle cx={target.x} cy={target.y + (hand ? 0 : below ? -8 : 8)} r="26" fill="transparent" className={`pointer-events-auto touch-none ${hand ? "cursor-grabbing" : "cursor-grab"}`}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setHand(point(e)); }} onPointerMove={(e) => hand && setHand(point(e))} onPointerUp={drop} onPointerCancel={() => setHand(null)} />
          </>
        )}
      </svg>
    </div>
  );
}
