import type { Strategy } from "./flow";
import { estimateTokens, type Model, type Tier } from "./models";

/* Model routing is a pure function: candidates and live signals in, an ordered list with reasons
   out. The runtime tries the list top to bottom. The same function drives the Models page. */

export type Health = { state: "closed" | "open"; fails: number; firstTokenMs: number | null };
export type RouteInput = {
  strategy: Strategy;
  promptTokens: number;
  difficulty: number;
  configured: (m: Model) => boolean;
  health: (id: string) => Health;
};
export type Ranked = { model: string; name: string; ok: boolean; why: string };

const TIER: Record<Tier, number> = { small: 0, mid: 1, large: 2 };
/** Agent turns are mostly input, so weigh the input price 4 to 1. */
const blended = (m: Model) => (m.usd.in * 4 + m.usd.out) / 5;
const price = (m: Model) => (blended(m) === 0 ? "free" : `$${blended(m).toFixed(2)} per M tokens, blended`);

export function rank(candidates: Model[], input: RouteInput): Ranked[] {
  const wanted = input.difficulty < 0.34 ? 0 : input.difficulty < 0.67 ? 1 : 2;
  const scored = candidates.map((model, order) => {
    const h = input.health(model.id);
    const blocked = !input.configured(model) ? "no API key"
      : h.state === "open" ? `circuit open after ${h.fails} failures`
      : input.promptTokens > model.context ? "prompt exceeds its context window"
      : null;
    const [score, why] =
      input.strategy === "cheapest" ? [blended(model), price(model)]
      // An unmeasured model sorts first, so it gets measured.
      : input.strategy === "fastest" ? [h.firstTokenMs ?? 0, h.firstTokenMs === null ? "not measured yet" : `${Math.round(h.firstTokenMs)} ms to first token`]
      : input.strategy === "adaptive" ? [Math.abs(TIER[model.tier] - wanted) * 1000 + blended(model), `${model.tier} model for difficulty ${input.difficulty.toFixed(2)}`]
      : [order, order === 0 ? "first in patch order" : `fallback ${order}`];
    return { model: model.id, name: model.name, ok: !blocked, why: blocked ?? why, score, order };
  });
  return scored
    .sort((a, b) => Number(b.ok) - Number(a.ok) || a.score - b.score || a.order - b.order)
    .map(({ model, name, ok, why }) => ({ model, name, ok, why }));
}

const HARD = /\b(why|prove|derive|analy[sz]e|compare|trade-?offs?|design|architect|debug|refactor|plan|strategy|optimi[sz]e|step[- ]by[- ]step)\b/gi;
const STRUCTURE = /```|^\s*(?:[-*]|\d+[.)])\s/gm;

// shortcut: a word-and-shape heuristic, swap in a small classifier model if traces show misroutes
export function difficulty(text: string, toolCount: number): number {
  const length = Math.min(1, estimateTokens(text) / 1500);
  const words = Math.min(1, (text.match(HARD)?.length ?? 0) / 3);
  const structure = Math.min(1, (text.match(STRUCTURE)?.length ?? 0) / 6);
  return 0.3 * length + 0.45 * words + 0.1 * structure + 0.15 * Math.min(1, toolCount / 6);
}
