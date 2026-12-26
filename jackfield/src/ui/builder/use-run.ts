"use client";
import { emptyRun, foldRun, reduceRun, type RunEvent, type RunView } from "@/core/events";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../client";

/** Maps server time to timeline time. Waiting for a person can take hours, so those gaps are
 *  squeezed to a second. */
export function clock(events: RunEvent[]) {
  const marks: { at: number; t: number }[] = [];
  let t = 0;
  events.forEach((e, i) => {
    const before = events[i - 1];
    if (before) t += Math.min(Math.max(0, e.at - before.at), before.type === "run.waiting" ? 1000 : Infinity);
    marks.push({ at: e.at, t });
  });
  const toT = (at: number) => {
    let lo = 0, hi = marks.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (marks[mid]!.at <= at) lo = mid; else hi = mid - 1; }
    const m = marks[lo], next = marks[lo + 1];
    if (!m) return 0;
    return next ? Math.min(next.t, m.t + (at - m.at)) : m.t + (at - m.at);
  };
  return { marks, toT, length: marks.at(-1)?.t ?? 0 };
}

/** One run on screen: followed live, then scrubbed. Everything shown is folded from its events. */
export function useRun(first: string | null) {
  const [id, setId] = useState(first);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [live, setLive] = useState<RunView | null>(null);
  const [lost, setLost] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const conversation = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!id) return;
    const source = new EventSource(`/api/studio/runs/${id}/events`);
    let batch: RunEvent[] = [];
    let frame = 0;
    // Tokens can arrive faster than the screen refreshes, so apply them once per frame.
    const flush = () => {
      frame = 0;
      const next = batch;
      batch = [];
      setEvents((all) => [...all, ...next]);
      setLive((view) => next.reduce(reduceRun, view ?? emptyRun()));
    };
    source.onmessage = (m) => {
      const event = JSON.parse(m.data as string) as RunEvent;
      batch.push(event);
      setLost(false);
      if (event.type === "run.finished") source.close();
      frame ||= requestAnimationFrame(flush);
    };
    source.onerror = () => { if (source.readyState !== EventSource.OPEN) setLost(true); };
    return () => { source.close(); cancelAnimationFrame(frame); };
  }, [id]);

  const open = useCallback((next: string | null) => { setId(next); setEvents([]); setLive(next ? emptyRun() : null); setCursor(null); setLost(false); }, []);
  const start = useCallback(async (agentId: string, input: string, fresh: boolean) => {
    const run = await api<{ id: string; conversationId: string }>("POST", `/api/studio/agents/${agentId}/runs`, { input, conversationId: fresh ? undefined : conversation.current });
    conversation.current = run.conversationId;
    open(run.id);
  }, [open]);

  const time = useMemo(() => clock(events), [events]);
  const view = useMemo(() => (cursor === null ? live : foldRun(events.filter((_, i) => time.marks[i]!.t <= cursor))), [cursor, live, events, time]);
  return { id, events, view, live, lost, time, cursor, setCursor, open, start };
}
export type RunState = ReturnType<typeof useRun>;
