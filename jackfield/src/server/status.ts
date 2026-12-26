import { MODELS, PROVIDERS, type Provider } from "@/core/models";
import { isConfigured } from "@/engine/providers";

/** Which providers have a key (or, for local models, an address). */
export const configuredProviders = () =>
  Object.fromEntries((Object.keys(PROVIDERS) as Provider[]).map((p) => [p, isConfigured(MODELS.find((m) => m.provider === p)!)])) as Record<Provider, boolean>;
