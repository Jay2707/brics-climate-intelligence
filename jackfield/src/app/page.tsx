import { STARTERS } from "@/core/starters";
import { Doors } from "@/ui/doors";
import { HeroRack } from "@/ui/hero-rack";
import { PatchPreview } from "@/ui/patch-preview";
import { RouterBench } from "@/ui/router-bench";
import { Brand } from "@/ui/shell";
import { ThemeToggle } from "@/ui/theme";
import { ToolPath } from "@/ui/tool-path";
import Link from "next/link";

const Section = ({ title, lead, children, well }: { title: string; lead: React.ReactNode; children: React.ReactNode; well?: boolean }) => (
  <section className={well ? "bg-well text-white" : ""}>
    <div className="mx-auto max-w-[1240px] px-4 py-20 sm:px-6 sm:py-24">
      <h2 className="wide max-w-[20ch] text-[clamp(28px,4.2vw,46px)] leading-[1.08]">{title}</h2>
      <p className={`mb-10 mt-4 max-w-[62ch] text-[17px] ${well ? "text-well-ink" : "text-ink-2"}`}>{lead}</p>
      {children}
    </div>
  </section>
);

export default function Home() {
  return (
    <>
      <header className="absolute inset-x-0 top-0 z-10 text-white">
        <div className="mx-auto flex max-w-[1240px] items-center gap-2 px-4 py-4 sm:px-6"><Brand /><span className="ml-auto [&_.btn]:text-white"><ThemeToggle /></span><Link href="/studio" className="btn">Open studio</Link></div>
      </header>
      <main>
        <section className="overflow-hidden bg-well text-white">
          <div className="mx-auto max-w-[1240px] px-4 pb-20 pt-28 sm:px-6 sm:pt-32 md:pb-36">
            <h1 className="wide text-[clamp(40px,8.1vw,104px)] !font-extrabold leading-[0.95] tracking-[-0.035em]">Swap the model.<br />Keep the agent.</h1>
            <div className="mb-12 mt-7 flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
              <p className="max-w-[54ch] text-[18px] leading-relaxed text-well-ink">Jackfield is an open-source agent builder that works like a modular synth. Models, tools and memory are modules. You connect them with patch cables, watch every step of a run, and deploy with one click.</p>
              <div className="flex gap-3"><Link href="/studio" className="btn btn-go !min-h-11 !px-5 !text-[15px]">Open the studio</Link><a href="#run-it" className="btn !min-h-11 !px-5 !text-[15px]">Run it yourself</a></div>
            </div>
            <HeroRack />
          </div>
        </section>

        <section className="bg-well-2">
          <div className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6">
            <img src="/builder.webp" width={2400} height={1500} alt="The Jackfield studio replaying a run. A router has sent a bug report to the Engineer agent, whose first model was down, so the run moved to the fallback." className="h-auto w-full rounded-[3px] border border-black/60 shadow-[0_30px_80px_-20px_rgb(0_0_0/0.8)]" />
            <p className="mt-5 max-w-[70ch] text-[15px] text-well-ink">A run is a list of events. The canvas, the trace and the timeline all read the same list, so dragging the playhead back shows exactly what each agent knew at that moment.</p>
          </div>
        </section>

        <Section title="Agents wired four ways" lead="Each starter is a different kind of orchestration, compiled to a LangGraph state graph. Open one, press Run, and take it apart.">
          <ul className="grid gap-5 sm:grid-cols-2">{STARTERS.map((s) => (
            <li key={s.id} className="faceplate shadow-(--drop)"><PatchPreview flow={s.flow} className="h-60 w-full rounded-t-[2px] bg-well" /><div className="p-5"><h3 className="wide text-[18px]">{s.pattern}</h3><p className="mt-1.5 text-[15px] text-ink-2">{s.description}</p></div></li>
          ))}</ul>
        </Section>

        <Section well title="A tool call has to earn it" lead="Whatever the tool and whoever wrote it, every call takes the same path. If a stage says no, the model gets the reason and can try something else. The run does not fall over.">
          <ToolPath />
        </Section>

        <Section title="Several models, one jack" lead="Plug more than one model into an agent and it has a queue. You choose how the queue is sorted. A model that fails three times rests for 30 seconds while the next one answers. This is the real routing function, with made-up latencies.">
          <RouterBench models={["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-6", "openai/gpt-6.2-sol", "google/gemini-3.8-flash"]} latency={{ "anthropic/claude-haiku-5-5": 410, "anthropic/claude-opus-5-6": 1150, "openai/gpt-6.2-sol": 780, "google/gemini-3.8-flash": 350 }} sample="Compare these two database designs, analyze the trade-offs, and plan a migration step by step." />
        </Section>

        <Section well title="Pull the power. The run carries on." lead="A checkpoint is saved between every model turn and every batch of tool calls. If a worker dies, its lease runs out and another worker picks up from the last checkpoint. Tools that change things are never called twice.">
          <Recovery />
        </Section>

        <Section title="One click, three ways in" lead="Deploying freezes the patch as a version and opens it as a REST API and an MCP server. One more switch opens a public chat page. Roll back by picking an older version. An agent can use another agent as a tool, because each one speaks MCP.">
          <Doors />
        </Section>

        <section id="run-it" className="border-t border-edge bg-plate">
          <div className="mx-auto grid max-w-[1240px] gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
            <div>
              <h2 className="wide text-[clamp(28px,4.2vw,46px)] leading-[1.08]">Running in one command</h2>
              <p className="mt-4 max-w-[52ch] text-[17px] text-ink-2">You need Docker. You do not need an API key: a built-in dry run stands in for the model and still calls real tools, so you can try every feature first.</p>
              <Link href="/studio" className="btn btn-go mt-6 !min-h-11 !px-5">Open the studio</Link>
            </div>
            <div>
              <pre className="screen overflow-x-auto px-4 py-3.5 !text-[13px]">{`docker compose up\n# then open http://localhost:3000`}</pre>
              <dl className="rule mt-6 border-y border-edge text-[15px]">{[["Orchestration", "LangGraph, with Postgres checkpoints"], ["Models", "Claude, OpenAI, Gemini, any OpenAI-compatible server"], ["Tools", "MCP over HTTP and stdio, plus a QuickJS sandbox"], ["State", "PostgreSQL for truth, Redis for speed"], ["Web", "Next.js, React Flow, server-sent events"]].map(([k, v]) => <div key={k} className="flex gap-4 py-2"><dt className="w-32 flex-none font-semibold">{k}</dt><dd className="text-ink-2">{v}</dd></div>)}</dl>
            </div>
          </div>
        </section>
      </main>
      <footer className="border-t border-edge bg-plate-2"><div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-[14px] text-ink-2 sm:px-6"><Brand /><span>MIT licensed. A jackfield is the British name for a patch bay.</span></div></footer>
    </>
  );
}

/** Two workers, one run. Widths are a sketch of the order of events, not a measurement. */
function Recovery() {
  const Bar = ({ at, w, kind, children }: { at: number; w: number; kind: string; children?: React.ReactNode }) => <span className={`absolute inset-y-2 grid place-items-center overflow-hidden rounded-[2px] border border-black/40 text-[12px] font-semibold ${kind}`} style={{ left: `${at}%`, width: `${w}%` }}>{children}</span>;
  return (
    <figure>
      <div className="overflow-x-auto"><div className="min-w-[720px]">
        {[["Worker A", <><Bar key="1" at={0} w={16} kind="bg-model text-[#14171a]">Model</Bar><Bar key="2" at={17} w={9} kind="bg-tools text-[#14171a]">Tool</Bar><Bar key="3" at={27} w={11} kind="bg-model/60 text-white">Model</Bar><span key="x" className="absolute inset-y-0 left-[38%] flex items-center gap-2 border-l-4 border-bad pl-2 text-[13px] font-semibold">Killed</span></>],
          ["Worker B", <><span key="0" className="absolute inset-y-0 left-[38%] flex w-[20%] items-center justify-center border-y border-dashed border-well-ink/50 text-[13px] text-well-ink">lease runs out</span><Bar key="1" at={58} w={15} kind="bg-model text-[#14171a]">Model, again</Bar><Bar key="2" at={74} w={9} kind="bg-tools text-[#14171a]">Tool</Bar><Bar key="3" at={84} w={16} kind="bg-model text-[#14171a]">Answer</Bar></>]].map(([name, bars]) => (
          <div key={name as string} className="flex items-center border-b border-well-line"><span className="wide w-28 flex-none text-[14px]">{name}</span><div className="relative h-16 flex-1">{bars}</div></div>
        ))}
        <div className="flex text-[13px] text-well-ink"><span className="w-28 flex-none pt-2">Checkpoints</span><div className="relative h-10 flex-1">{[0, 16.5, 26.5, 73.5, 83.5, 100].map((x) => <span key={x} className="absolute top-0 h-4 w-0.5 -translate-x-1/2 bg-memory" style={{ left: `${x}%` }} />)}</div></div>
      </div></div>
      <figcaption className="mt-3 max-w-[70ch] text-[15px] text-well-ink">The test suite does this for real. It starts a worker, kills it with SIGKILL in the middle of a run, and checks that a second worker finishes the run without repeating a completed step.</figcaption>
    </figure>
  );
}
