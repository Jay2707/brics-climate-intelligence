import { BLANK, STARTERS } from "@/core/starters";
import { agents, db, runs } from "@/db";
import { requireStudioPage } from "@/server/auth";
import { Led, type LedState } from "@/ui/bits";
import { ago } from "@/ui/format";
import { DeleteAgent, NewAgent } from "@/ui/new-agent";
import { PatchPreview } from "@/ui/patch-preview";
import { Title } from "@/ui/shell";
import { configuredProviders } from "@/server/status";
import { desc, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Agents" };
const LED: Record<string, LedState> = { done: "ok", failed: "bad", waiting: "wait", running: "run", queued: "run", cancelled: "off" };
const SAID: Record<string, string> = { done: "Last run finished", failed: "Last run failed", waiting: "Waiting for your approval", running: "Running now", queued: "Queued", cancelled: "Last run stopped" };

export default async function Page() {
  await requireStudioPage();
  const [all, last] = await Promise.all([
    db.select().from(agents).orderBy(desc(agents.updatedAt)),
    db.selectDistinctOn([runs.agentId], { agentId: runs.agentId, id: runs.id, status: runs.status, at: runs.createdAt }).from(runs).orderBy(runs.agentId, desc(runs.createdAt)),
  ]);
  const [{ waiting }] = (await db.select({ waiting: sql<number>`count(*)`.mapWith(Number) }).from(runs).where(sql`${runs.status} = 'waiting'`)) as [{ waiting: number }];
  const keys = configuredProviders();
  const hasKey = keys.anthropic || keys.openai || keys.google || keys.local;

  return (
    <>
      <Title aside={<NewAgent starters={[{ id: "", name: "Blank", pattern: "One agent, one model", description: "An input, an agent and an output, already patched.", preview: <PatchPreview flow={BLANK} className="h-24 w-full bg-well" /> }, ...STARTERS.map(({ flow, ...s }) => ({ ...s, preview: <PatchPreview flow={flow} className="h-24 w-full bg-well" /> }))]} />}>Agents</Title>
      {!hasKey && <p className="mb-6 border-l-4 border-tools bg-plate px-3 py-2 text-sm">No model keys are set, so agents use the built-in dry run. It calls real tools but no model. Add <code className="mono">ANTHROPIC_API_KEY</code>, <code className="mono">OPENAI_API_KEY</code> or <code className="mono">GOOGLE_API_KEY</code> to <code className="mono">.env</code> to use real ones.</p>}
      {waiting > 0 && <p className="mb-6 border-l-4 border-flow bg-plate px-3 py-2 text-sm"><Link href="/studio/runs?status=waiting" className="font-semibold underline underline-offset-2">{waiting === 1 ? "One run is" : `${waiting} runs are`} waiting for your approval</Link></p>}
      {!all.length && <p className="text-ink-2">No agents yet. Start one from a patch above.</p>}
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {all.map((a) => {
          const run = last.find((r) => r.agentId === a.id);
          return (
            <li key={a.id} className="faceplate group flex flex-col shadow-(--drop) focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-model hover:brightness-[1.03]">
              <PatchPreview flow={a.draft} className="h-44 w-full rounded-t-[2px] bg-well" />
              <div className="flex flex-1 flex-col p-4">
                <h2 className="wide text-[16px]"><Link href={`/studio/a/${a.id}`} className="outline-none after:absolute after:inset-0">{a.name}</Link></h2>
                <p className="mt-1 flex-1 text-sm text-ink-2">{a.description}</p>
                <div className="mt-3 flex items-center gap-4 border-t border-edge pt-2.5 text-[13px]">
                  <span className="flex items-center gap-1.5"><Led on={a.liveVersion ? "ok" : "off"} />{a.liveVersion ? `v${a.liveVersion} live` : "Not deployed"}</span>
                  {run && <Link href={`/studio/a/${a.id}?run=${run.id}`} className="relative z-10 flex items-center gap-1.5 underline-offset-2 hover:underline"><Led on={LED[run.status]!} />{SAID[run.status]}, {ago(run.at)}</Link>}
                  <DeleteAgent id={a.id} name={a.name} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
