"use client";
import { useEffect, useState } from "react";
import { Button, Choice, Icon, Led, type LedState } from "./bits";

const STAGES = [
  ["Validate", "Arguments are checked against the tool's own schema."],
  ["Approve", "Tools set to ask wait for a person. The worker is freed meanwhile."],
  ["Journal", "The call is written to Postgres before it happens."],
  ["Rate limit", "60 calls a minute per tool, counted in Redis across every worker."],
  ["Execute", "Over MCP or in a WebAssembly sandbox. 30 seconds, then it is cut off."],
  ["Clip", "Long results are shortened so they cannot flood the context."],
] as const;
/* Each story ends where run-tool.ts would end it, with the text the model would get back. */
const STORIES = {
  read: { label: "Look up an order", call: 'lookup_order({ "order_id": "A-1042" })', stop: 6, result: '{ "order_id": "A-1042", "customer": "Mira Sen", "status": "delivered" … }' },
  write: { label: "Issue a refund", call: 'issue_refund({ "order_id": "A-1042", "amount": 89.5, … })', stop: 1, result: '{ "refunded": 89.5, "order_id": "A-1042" }' },
  bad: { label: "Bad arguments", call: 'lookup_order({ "order_id": 1042 })', stop: 0, result: "Error: Invalid arguments. order_id: Invalid input: expected string, received number" },
} as const;
type Story = keyof typeof STORIES;

export function ToolPath() {
  const [story, setStory] = useState<Story>("read");
  const [at, setAt] = useState(6);
  const [answer, setAnswer] = useState<"none" | "yes" | "no">("none");
  const s = STORIES[story];
  const holds = story === "write" && at === 1 && answer === "none";
  const over = story === "bad" ? at >= 0 : answer === "no" ? true : at >= 6;

  useEffect(() => {
    if (holds || over) return;
    const t = setTimeout(() => setAt((v) => v + 1), 420);
    return () => clearTimeout(t);
  }, [at, holds, over]);
  const play = (next: Story) => { setStory(next); setAnswer("none"); setAt(0); };

  const led = (i: number): LedState => {
    if (story === "bad") return i === 0 ? "bad" : "off";
    if (answer === "no") return i < 1 ? "ok" : i === 1 ? "bad" : "off";
    if (i === at && holds) return "wait";
    return i < at ? "ok" : i === at ? "run" : "off";
  };
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3"><Choice name="Example call" value={story} onChange={play} options={(Object.keys(STORIES) as Story[]).map((k) => ({ value: k, label: STORIES[k].label }))} /><Button onClick={() => play(story)}><Icon name="play" size={13} />Send it again</Button></div>
      <div className="screen mb-4 overflow-x-auto whitespace-nowrap px-4 py-3 !text-[13px]"><span className="text-screen-dim">model calls </span>{s.call}</div>
      <ol className="grid gap-1 sm:grid-cols-3 lg:grid-cols-6">
        {STAGES.map(([name, what], i) => (
          <li key={name} className={`faceplate flex flex-col p-4 ${led(i) === "off" ? "opacity-60" : ""} ${led(i) === "wait" ? "outline-2 outline-tools" : ""}`}>
            <span className="flex items-center gap-2"><Led on={led(i)} /><span className="wide text-[14px]">{name}</span></span>
            <span className="mt-2 text-[13px] leading-snug text-ink-2">{what}</span>
            {i === 1 && holds && <span className="mt-3 flex gap-1.5"><Button kind="go" className="!min-h-8 flex-1 !px-2 !text-[13px]" onClick={() => { setAnswer("yes"); setAt(2); }}>Approve</Button><Button className="!min-h-8 flex-1 !px-2 !text-[13px]" onClick={() => setAnswer("no")}>Reject</Button></span>}
          </li>
        ))}
      </ol>
      <div className="screen mt-4 min-h-[45px] overflow-x-auto whitespace-nowrap px-4 py-3 !text-[13px]" aria-live="polite"><span className="text-screen-dim">model gets </span>{over ? (answer === "no" ? "The operator declined this call." : s.result) : holds ? <span className="text-screen-dim">nothing yet, a person has to answer</span> : ""}</div>
    </div>
  );
}
