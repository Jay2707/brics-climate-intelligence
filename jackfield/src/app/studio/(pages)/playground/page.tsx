import { agents, db, takes } from "@/db";
import { requireStudioPage } from "@/server/auth";
import { configuredProviders } from "@/server/status";
import { Playground } from "@/ui/playground";
import { Title } from "@/ui/shell";
import { desc } from "drizzle-orm";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Playground" };

export default async function Page() {
  await requireStudioPage();
  const [all, recent] = await Promise.all([db.select().from(agents).orderBy(agents.name), db.select().from(takes).orderBy(desc(takes.createdAt)).limit(30)]);
  const configured = configuredProviders();
  const ready = ([["anthropic", "anthropic/claude-sonnet-5-6"], ["openai", "openai/gpt-6.2-sol"], ["google", "google/gemini-3.8-flash"]] as const).filter(([p]) => configured[p]).map(([, m]) => m);
  return (
    <>
      <Title>Playground</Title>
      <Playground takes={recent} configured={configured} first={ready.length ? ready : ["sim/dry-run"]} agents={all.map(({ id, name }) => ({ id, name }))}
        sources={all.flatMap((a) => a.draft.nodes.flatMap((n) => (n.kind === "agent" ? [{ agentId: a.id, agent: a.name, nodeId: n.id, label: n.label, system: n.config.system, prompt: n.config.prompt }] : [])))} />
    </>
  );
}
