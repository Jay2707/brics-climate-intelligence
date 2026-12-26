export const PROVIDERS = {
  anthropic: { name: "Anthropic", env: "ANTHROPIC_API_KEY" },
  openai: { name: "OpenAI", env: "OPENAI_API_KEY" },
  google: { name: "Google", env: "GOOGLE_API_KEY" },
  local: { name: "Local", env: "LOCAL_LLM_URL" },
  sim: { name: "Built in", env: null },
} as const;

export type Provider = keyof typeof PROVIDERS;
export type Tier = "small" | "mid" | "large";

export type Model = {
  /** Stable id stored in flows: provider/api-name. */
  id: string;
  name: string;
  provider: Provider;
  tier: Tier;
  context: number;
  /** USD per million tokens. */
  usd: { in: number; out: number; cached: number };
  /** Prompts above this many tokens are billed at a higher rate. */
  long?: { above: number; in: number; out: number; cached: number };
  note: string;
};

// Prices are list prices checked 2026-12-26. Adding a model is one line here.
export const MODELS: Model[] = [
  { id: "anthropic/claude-opus-5-6", name: "Claude Opus 5.6", provider: "anthropic", tier: "large", context: 1_000_000, usd: { in: 4, out: 20, cached: 0.2 }, note: "Hard reasoning and long tool loops" },
  { id: "anthropic/claude-sonnet-5-6", name: "Claude Sonnet 5.6", provider: "anthropic", tier: "mid", context: 1_000_000, usd: { in: 2, out: 10, cached: 0.1 }, note: "Everyday agent work" },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "anthropic", tier: "small", context: 1_000_000, usd: { in: 0.1, out: 0.5, cached: 0.01 }, long: { above: 100_000, in: 0.5, out: 2.5, cached: 0.05 }, note: "Routing, extraction, high volume" },
  { id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra", provider: "openai", tier: "large", context: 922_000, usd: { in: 8, out: 40, cached: 0.4 }, long: { above: 272_000, in: 16, out: 60, cached: 0.8 }, note: "OpenAI flagship" },
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai", tier: "mid", context: 922_000, usd: { in: 2, out: 10, cached: 0.1 }, long: { above: 272_000, in: 4, out: 15, cached: 0.2 }, note: "Everyday agent work" },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna", provider: "openai", tier: "small", context: 922_000, usd: { in: 0.1, out: 0.5, cached: 0.01 }, long: { above: 272_000, in: 0.2, out: 0.75, cached: 0.02 }, note: "Routing, extraction, high volume" },
  { id: "google/gemini-4-carbon", name: "Gemini 4 Carbon", provider: "google", tier: "large", context: 1_048_576, usd: { in: 4, out: 20, cached: 0.2 }, note: "Google flagship" },
  // Intro price of 0.75 / 3.75 ends 2026-12-31; the standing price is used so estimates never run low.
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", provider: "google", tier: "mid", context: 1_048_576, usd: { in: 1.5, out: 7.5, cached: 0.15 }, note: "Fast, wide context" },
  { id: "google/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", provider: "google", tier: "small", context: 1_048_576, usd: { in: 0.3, out: 2.5, cached: 0.03 }, note: "Routing, extraction, high volume" },
  { id: "local/default", name: "Local model", provider: "local", tier: "small", context: 32_000, usd: { in: 0, out: 0, cached: 0 }, note: "Any OpenAI-compatible server: Ollama, vLLM, LM Studio" },
  { id: "sim/dry-run", name: "Dry run", provider: "sim", tier: "small", context: 1_000_000, usd: { in: 0, out: 0, cached: 0 }, note: "Scripted stand-in. Calls real tools, calls no model" },
  { id: "sim/outage", name: "Dry run: outage", provider: "sim", tier: "small", context: 1_000_000, usd: { in: 0, out: 0, cached: 0 }, note: "Always returns 503, for rehearsing failover" },
];

export const modelById = (id: string) => MODELS.find((m) => m.id === id);
export const apiName = (model: Model) => model.id.slice(model.id.indexOf("/") + 1);

export type Usage = { in: number; out: number; cached: number };

/** `usage.in` includes cached tokens. */
export function costOf(model: Model, usage: Usage): number {
  const rate = model.long && usage.in > model.long.above ? model.long : model.usd;
  const fresh = Math.max(0, usage.in - usage.cached);
  return (fresh * rate.in + usage.cached * rate.cached + usage.out * rate.out) / 1e6;
}

/** Rough enough for routing and budgets, never used for billing. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
