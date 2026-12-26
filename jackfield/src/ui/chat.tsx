"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Icon, Led } from "./bits";
import { message, stream } from "./client";
import { Brand } from "./shell";
import { ThemeToggle } from "./theme";

type Event = { type: "start"; conversationId: string } | { type: "step"; label: string } | { type: "reset" } | { type: "token"; text: string } | { type: "waiting" } | { type: "resumed" } | { type: "done"; output: string | null };
type Turn = { who: "you" | "agent"; text: string; note?: string; busy?: boolean; failed?: boolean };

/** The page strangers see. Shows what step the agent is on, never how it is built. */
export function Chat({ slug, name, description, sample }: { slug: string; name: string; description: string; sample: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const conversation = useRef<string | undefined>(undefined);
  const end = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController | null>(null);
  const busy = turns.at(-1)?.busy ?? false;
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: "end" }); }, [turns]);
  useEffect(() => () => stop.current?.abort(), []);

  const last = (change: (t: Turn) => Turn) => setTurns((all) => all.with(-1, change(all.at(-1)!)));
  const send = async (input: string) => {
    if (busy || !input.trim()) return;
    setText("");
    setTurns((all) => [...all, { who: "you", text: input }, { who: "agent", text: "", busy: true, note: "Starting" }]);
    stop.current = new AbortController();
    let finished = false;
    try {
      for await (const e of stream<Event>(`/api/chat/${slug}`, { input, conversationId: conversation.current }, stop.current.signal)) {
        if (e.type === "start") conversation.current = e.conversationId;
        else if (e.type === "step") last((t) => ({ ...t, note: e.label }));
        else if (e.type === "reset") last((t) => ({ ...t, text: "" }));
        else if (e.type === "token") last((t) => ({ ...t, text: t.text + e.text }));
        else if (e.type === "waiting") last((t) => ({ ...t, note: "Waiting for a person to approve this step" }));
        else if (e.type === "resumed") last((t) => ({ ...t, note: "Carrying on" }));
        else if (e.type === "done") { finished = true; last((t) => (e.output === null ? { ...t, busy: false, failed: true, text: "Something went wrong on our side. Please try again." } : { ...t, busy: false, text: e.output || "It finished without an answer." })); }
      }
      if (!finished) throw new Error("The connection dropped before the answer was ready");
    } catch (e) { if (!stop.current.signal.aborted) last((t) => ({ ...t, busy: false, failed: true, text: message(e) })); }
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-edge bg-plate"><div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3"><h1 className="wide min-w-0 flex-1 truncate text-[17px]">{name}</h1><ThemeToggle /></div></header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-8">
        {!turns.length && (
          <div className="my-auto pb-10">
            <p className="mb-6 max-w-[48ch] text-xl leading-snug">{description || `Ask ${name} something.`}</p>
            {sample && <button type="button" className="faceplate max-w-[60ch] px-4 py-3 text-left text-[15px] hover:brightness-105" onClick={() => send(sample)}><span className="mb-0.5 block text-[13px] text-ink-2">Try this</span>{sample}</button>}
          </div>
        )}
        <ol className="space-y-6" aria-live="polite">{turns.map((t, i) => (
          <li key={i} className={t.who === "you" ? "ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-[3px] bg-ink px-3.5 py-2.5 text-plate" : "max-w-[70ch]"}>
            {t.who === "agent" && t.busy && <p className="mb-1.5 flex items-center gap-2 text-[13px] text-ink-2"><Led on={t.note?.startsWith("Waiting") ? "wait" : "run"} />{t.note}</p>}
            <div className={`whitespace-pre-wrap break-words ${t.busy && t.text ? "caret" : ""} ${t.failed ? "border-l-4 border-bad pl-3" : ""}`}>{t.text}</div>
          </li>
        ))}</ol>
        <div ref={end} className="h-6 flex-none scroll-mb-40" />
      </main>
      <form className="sticky bottom-0 border-t border-edge bg-plate" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <div className="mx-auto flex max-w-3xl items-end gap-2 px-4 py-3">
          <textarea className="field max-h-48 !min-h-[42px] [field-sizing:content]" rows={1} aria-label="Message" placeholder="Write a message" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
          {busy ? <Button className="!min-h-[42px]" onClick={() => { stop.current?.abort(); last((t) => ({ ...t, busy: false, text: t.text || "Stopped watching. The agent may still finish this step." })); }}><Icon name="stop" />Stop</Button> : <button type="submit" className="btn btn-go !min-h-[42px]" disabled={!text.trim()}>Send</button>}
        </div>
        <p className="mx-auto flex max-w-3xl items-center gap-1.5 px-4 pb-3 text-[12px] text-ink-2 [&_a]:!text-[12px]">Made with <Brand /></p>
      </form>
    </div>
  );
}
