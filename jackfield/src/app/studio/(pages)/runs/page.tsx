import { agents, db, runs } from "@/db";
import { requireStudioPage } from "@/server/auth";
import { Led, type LedState } from "@/ui/bits";
import { ago, count, ms, usd } from "@/ui/format";
import { Title } from "@/ui/shell";
import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Runs" };
const STATUS: Record<string, [LedState, string]> = { queued: ["run", "Queued"], running: ["run", "Running"], waiting: ["wait", "Waiting for you"], done: ["ok", "Done"], failed: ["bad", "Failed"], cancelled: ["off", "Stopped"] };
const FROM = { studio: "Studio", api: "API", chat: "Chat page", mcp: "MCP" };
const SHOWN = 100;

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireStudioPage();
  const picked = (await searchParams).status;
  const status = picked && picked in STATUS ? (picked as typeof runs.$inferSelect["status"]) : undefined;
  const rows = await db.select({ id: runs.id, agentId: runs.agentId, agent: agents.name, input: runs.input, status: runs.status, source: runs.source, version: runs.version, usd: runs.usd, tokensIn: runs.tokensIn, tokensOut: runs.tokensOut, createdAt: runs.createdAt, finishedAt: runs.finishedAt })
    .from(runs).innerJoin(agents, eq(agents.id, runs.agentId)).where(status && eq(runs.status, status)).orderBy(desc(runs.createdAt)).limit(SHOWN);
  return (
    <>
      <Title>Runs</Title>
      <nav aria-label="Filter by status" className="mb-4 flex flex-wrap gap-1.5">
        {[[undefined, "All"], ["waiting", "Waiting for you"], ["running", "Running"], ["done", "Done"], ["failed", "Failed"]].map(([s, label]) => <Link key={label} href={s ? `?status=${s}` : "/studio/runs"} aria-current={status === s ? "page" : undefined} className={`btn !min-h-8 !text-[13px] ${status === s ? "!bg-ink !text-plate [background-image:none]" : ""}`}>{label}</Link>)}
      </nav>
      {!rows.length ? <p className="text-ink-2">{status ? "No runs with this status." : "No runs yet. Open an agent and press Run."}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-[13px] text-ink-2"><tr className="border-b border-edge-2">{["Status", "Agent", "Message", "From", "Took", "Tokens", "Cost", "Started"].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="[&>tr]:border-b [&>tr]:border-edge">{rows.map((r) => (
              <tr key={r.id} className="relative hover:bg-plate">
                <td className="whitespace-nowrap py-2.5 pr-4"><span className="flex items-center gap-2"><Led on={STATUS[r.status]![0]} />{STATUS[r.status]![1]}</span></td>
                <td className="whitespace-nowrap py-2.5 pr-4 font-semibold"><Link href={`/studio/a/${r.agentId}?run=${r.id}`} className="after:absolute after:inset-0">{r.agent}</Link></td>
                <td className="max-w-0 truncate py-2.5 pr-4 text-ink-2 sm:w-1/3">{r.input}</td>
                <td className="whitespace-nowrap py-2.5 pr-4">{FROM[r.source]}{r.version ? ` v${r.version}` : ", draft"}</td>
                <td className="mono whitespace-nowrap py-2.5 pr-4">{r.finishedAt ? ms(r.finishedAt.getTime() - r.createdAt.getTime()) : "–"}</td>
                <td className="mono whitespace-nowrap py-2.5 pr-4">{count(r.tokensIn + r.tokensOut)}</td>
                <td className="mono whitespace-nowrap py-2.5 pr-4">{usd(r.usd)}</td>
                <td className="whitespace-nowrap py-2.5 text-ink-2">{ago(r.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table>
          {rows.length === SHOWN && <p className="mt-3 text-[13px] text-ink-2">Showing the latest {SHOWN}.</p>}
        </div>
      )}
    </>
  );
}
