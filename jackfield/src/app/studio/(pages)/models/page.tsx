import { MODELS, PROVIDERS, type Provider } from "@/core/models";
import { readHealth } from "@/engine/health";
import { requireStudioPage } from "@/server/auth";
import { configuredProviders } from "@/server/status";
import { Led } from "@/ui/bits";
import { count, ms, usd } from "@/ui/format";
import { RouterBench } from "@/ui/router-bench";
import { Title } from "@/ui/shell";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Models" };

export default async function Page() {
  await requireStudioPage();
  const configured = configuredProviders();
  const health = await readHealth(MODELS.map((m) => m.id));
  const latency = Object.fromEntries(MODELS.map((m) => [m.id, health.get(m.id)!.firstTokenMs]));
  return (
    <>
      <Title>Models</Title>
      <div className="mb-12 overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-[13px] text-ink-2"><tr className="border-b border-edge-2">{["Model", "Good for", "Input", "Cached", "Output", "Context", "First token", "Status"].map((h, i) => <th key={h} scope="col" className={`py-2 pr-4 font-semibold ${i > 1 && i < 7 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="[&>tr]:border-b [&>tr]:border-edge">
            {MODELS.map((m) => {
              const h = health.get(m.id)!;
              const ready = configured[m.provider];
              return (
                <tr key={m.id}>
                  <th scope="row" className="py-2.5 pr-4 font-semibold">{m.name}<span className="block text-[13px] font-normal text-ink-2">{PROVIDERS[m.provider].name}</span></th>
                  <td className="py-2.5 pr-4 text-ink-2">{m.note}</td>
                  {[m.usd.in, m.usd.cached, m.usd.out].map((v, i) => <td key={i} className="mono py-2.5 pr-4 text-right">{usd(v)}</td>)}
                  <td className="mono py-2.5 pr-4 text-right">{count(m.context)}</td>
                  <td className="mono py-2.5 pr-4 text-right">{h.firstTokenMs === null ? "–" : ms(h.firstTokenMs)}</td>
                  <td className="whitespace-nowrap py-2.5"><span className="flex items-center gap-2"><Led on={h.state === "open" ? "bad" : ready ? "ok" : "off"} />{h.state === "open" ? "Resting after failures" : ready ? "Ready" : `Set ${PROVIDERS[m.provider].env}`}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-[13px] text-ink-2">List prices in US dollars per million tokens, checked 26 December 2026. Some models charge more for very long prompts, and run costs account for that. Edit <code className="mono">src/core/models.ts</code> to add a model.</p>
      </div>
      <h2 className="wide mb-1 text-xl">Try the router</h2>
      <p className="mb-5 max-w-[65ch] text-sm text-ink-2">The function that picks a model in a run, with the latencies measured above. Nothing is sent to a model.</p>
      <RouterBench latency={latency} configured={Object.values(configured).filter(Boolean).length > 1 ? configured : undefined} sample="Compare these two database designs and explain the trade-offs."
        models={["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-6", "openai/gpt-6.2-sol", "google/gemini-3.8-flash"].concat((Object.keys(configured) as Provider[]).includes("local") && configured.local ? ["local/default"] : [])} />
    </>
  );
}
