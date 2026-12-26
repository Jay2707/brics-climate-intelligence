"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { Button, Field, Icon, Note } from "./bits";
import { api, message } from "./client";

type Starter = { id: string; name: string; pattern: string; description: string; preview: ReactNode };

export function NewAgent({ starters }: { starters: Starter[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = starters.find((s) => s.id === pick)!;
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const a = await api<{ id: string }>("POST", "/api/studio/agents", { name: name.trim() || (pick ? chosen.name : "New agent"), description: pick ? chosen.description : "", starter: pick || undefined });
      router.push(`/studio/a/${a.id}`);
    } catch (e) { setError(message(e)); setBusy(false); }
  };
  return (
    <>
      <Button kind="go" onClick={() => dialog.current!.showModal()}><Icon name="plus" />New agent</Button>
      <dialog ref={dialog} aria-labelledby="new-title" className="faceplate m-auto w-[min(860px,calc(100vw-2rem))] p-0 backdrop:bg-black/60" onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <form className="p-5" onSubmit={(e) => { e.preventDefault(); create(); }}>
          <h2 id="new-title" className="wide mb-4 text-xl">New agent</h2>
          <fieldset className="mb-5"><legend className="mb-2 text-[13px] font-semibold">Start from</legend>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{starters.map((s) => (
              <label key={s.id} className="block border-2 border-edge has-checked:border-flow has-focus-visible:outline-2 has-focus-visible:outline-model">
                <input type="radio" name="starter" className="sr-only" checked={pick === s.id} onChange={() => setPick(s.id)} />
                {s.preview}
                <span className="block p-2.5"><span className="block text-sm font-semibold">{s.name}</span><span className="block text-[13px] text-ink-2">{s.pattern}</span></span>
              </label>
            ))}</div>
          </fieldset>
          <Field label="Name"><input className="field" maxLength={60} value={name} placeholder={pick ? chosen.name : "New agent"} onChange={(e) => setName(e.target.value)} /></Field>
          {error && <div className="mt-3"><Note tone="bad">{error}</Note></div>}
          <div className="mt-5 flex justify-end gap-2"><Button onClick={() => dialog.current!.close()}>Cancel</Button><button type="submit" className="btn btn-go" disabled={busy}>{busy ? "Creating" : "Create agent"}</button></div>
        </form>
      </dialog>
    </>
  );
}

export function DeleteAgent({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  return (
    <Button kind="bare" className="btn-icon relative z-10 ml-auto" aria-label={`Delete ${name}`} onClick={async () => {
      if (!confirm(`Delete ${name}? Its versions, runs and memories go with it, and its API stops answering.`)) return;
      try { await api("DELETE", `/api/studio/agents/${id}`); router.refresh(); } catch (e) { alert(message(e)); }
    }}><Icon name="trash" /></Button>
  );
}
