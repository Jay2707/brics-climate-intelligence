"use client";
import type { Flow } from "@/core/flow";
import type { StudioAgent } from "@/server/agents";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, message } from "../client";

type Doc = { name: string; description: string; flow: Flow };
type History = { doc: Doc; past: Doc[]; future: Doc[]; key: string; at: number };
export type SaveState = { status: "saved" | "saving" } | { status: "failed"; error: string; conflict: boolean };

/** The agent being edited: undo history plus autosave. A save carries the revision it started
 *  from, so two tabs cannot silently overwrite each other. */
export function useFlow(agent: StudioAgent) {
  const [h, setH] = useState<History>({ doc: { name: agent.name, description: agent.description, flow: agent.draft }, past: [], future: [], key: "", at: 0 });
  const [save, setSave] = useState<SaveState>({ status: "saved" });
  const latest = useRef(h.doc);
  const stored = useRef(h.doc);
  const rev = useRef(agent.rev);
  const queue = useRef<Promise<void>>(Promise.resolve());

  /** Edits sharing a key within a second undo as one step, so typing a word is not five undos. */
  const edit = useCallback((change: (doc: Doc) => Doc, key = "") => setH((s) => {
    const doc = change(s.doc);
    if (doc === s.doc) return s;
    const merge = key !== "" && key === s.key && Date.now() - s.at < 1000;
    return { doc, past: merge ? s.past : [...s.past.slice(-99), s.doc], future: [], key, at: Date.now() };
  }), []);
  const editFlow = useCallback((change: (flow: Flow) => Flow, key?: string) => edit((d) => { const flow = change(d.flow); return flow === d.flow ? d : { ...d, flow }; }, key), [edit]);
  const undo = useCallback(() => setH((s) => (s.past.length ? { doc: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.doc, ...s.future], key: "", at: 0 } : s)), []);
  const redo = useCallback(() => setH((s) => (s.future.length ? { doc: s.future[0]!, past: [...s.past, s.doc], future: s.future.slice(1), key: "", at: 0 } : s)), []);

  /** Save now if needed. Resolves once the server has everything on screen. */
  const flush = useCallback(() => {
    const work = queue.current.catch(() => {}).then(async () => {
      while (stored.current !== latest.current) {
        const doc = latest.current;
        setSave({ status: "saving" });
        try {
          rev.current = (await api<{ rev: number }>("PUT", `/api/studio/agents/${agent.id}`, { ...doc, rev: rev.current })).rev;
          stored.current = doc;
        } catch (e) {
          setSave({ status: "failed", error: message(e), conflict: (e as { status?: number }).status === 409 });
          throw e;
        }
      }
      setSave({ status: "saved" });
    });
    queue.current = work;
    return work;
  }, [agent.id]);

  useEffect(() => {
    latest.current = h.doc;
    if (stored.current === h.doc) return;
    const timer = setTimeout(() => flush().catch(() => {}), 600);
    return () => clearTimeout(timer);
  }, [h.doc, flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (stored.current !== latest.current) e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => { removeEventListener("beforeunload", warn); flush().catch(() => {}); };
  }, [flush]);

  return { ...h.doc, edit, editFlow, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0, save, flush };
}
