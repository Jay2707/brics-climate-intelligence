"use client";
import { useCallback, useEffect, useState } from "react";
import { Button, Field, Icon, JackArt, Led, Note } from "./bits";
import { api, message } from "./client";
import { ms, plural } from "./format";
import type { StudioTool } from "./types";

type ToolInfo = StudioTool["tools"][number];
type Prop = { type?: string; description?: string; enum?: unknown[]; default?: unknown };

export function ToolShelf() {
  const [sources, setSources] = useState<StudioTool[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<StudioTool[]>("GET", "/api/studio/tools").then(setSources, (e) => setError(message(e))), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-6">
        {error && <Note tone="bad">{error}</Note>}
        {!sources && !error && <p className="text-ink-2" role="status">Asking each server what it offers…</p>}
        {sources?.map((s) => (
          <section key={s.id} className="faceplate">
            <header className="flex items-center gap-3 p-4">
              <JackArt signal="tools" size={22} />
              <div className="min-w-0 flex-1"><h2 className="wide text-[16px]">{s.name}</h2><p className="mono truncate text-ink-2">{s.transport === "builtin" ? "part of Jackfield" : `${s.transport}: ${s.target}`}</p></div>
              <span className="flex items-center gap-1.5 text-[13px]"><Led on={s.error ? "bad" : "ok"} />{s.error ? "Not answering" : plural(s.tools.length, "tool")}</span>
              {s.origin === "studio" && <Button kind="bare" className="btn-icon" aria-label={`Remove ${s.name}`} onClick={async () => { if (confirm(`Remove ${s.name}? Agents that use its tools will fail until you add it back.`)) { try { await api("DELETE", "/api/studio/tools", { id: s.id }); await load(); } catch (e) { setError(message(e)); } } }}><Icon name="trash" /></Button>}
            </header>
            {s.error && <div className="px-4 pb-4"><Note tone="bad">{s.error}</Note></div>}
            <ul className="rule border-t border-edge">{s.tools.map((t) => <ToolRow key={t.name} source={s.id} tool={t} />)}</ul>
          </section>
        ))}
      </div>
      <AddServer onAdded={load} />
    </div>
  );
}

function ToolRow({ source, tool }: { source: string; tool: ToolInfo }) {
  return (
    <li>
      <details className="group">
        <summary className="flex list-none items-center gap-3 px-4 py-2.5 hover:bg-plate-hi [&::-webkit-details-marker]:hidden">
          <span className="transition-transform group-open:rotate-90"><Icon name="right" size={14} /></span>
          <span className="mono w-36 flex-none truncate font-medium sm:w-44">{tool.name}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-ink-2 group-open:whitespace-normal">{tool.description}</span>
          <span className="hidden whitespace-nowrap text-[13px] sm:inline">{tool.readOnly ? "Reads only" : "Changes things"}</span>
        </summary>
        <TryTool source={source} tool={tool} />
      </details>
    </li>
  );
}

function TryTool({ source, tool }: { source: string; tool: ToolInfo }) {
  const props = Object.entries((tool.schema.properties ?? {}) as Record<string, Prop>);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(props.filter(([, p]) => p.default !== undefined).map(([k, p]) => [k, String(p.default)])));
  const [answer, setAnswer] = useState<{ ok: boolean; result: string; ms: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async () => {
    if (!tool.readOnly && !confirm(`${tool.name} changes things for real. Call it?`)) return;
    setError(null);
    let args: Record<string, unknown>;
    try {
      args = Object.fromEntries(props.filter(([k]) => values[k]).map(([k, p]) => {
        const v = values[k]!;
        return [k, p.type === "string" || p.enum ? v : p.type === "number" || p.type === "integer" ? Number(v) : JSON.parse(v)];
      }));
    } catch { setError("Lists and objects have to be valid JSON"); return; }
    setBusy(true);
    try { setAnswer(await api("POST", "/api/studio/tools/try", { source, tool: tool.name, args })); } catch (e) { setError(message(e)); }
    setBusy(false);
  };
  return (
    <form className="space-y-3 bg-plate-2 px-4 py-4" onSubmit={(e) => { e.preventDefault(); call(); }}>
      {props.map(([k, p]) => (
        <Field key={k} label={`${k}${tool.schema.required?.includes(k) ? "" : " (optional)"}`} hint={p.description}>
          {p.enum ? <select className="field" value={values[k] ?? ""} onChange={(e) => setValues({ ...values, [k]: e.target.value })}><option value="" />{p.enum.map((v) => <option key={String(v)}>{String(v)}</option>)}</select>
            : p.type === "boolean" ? <select className="field" value={values[k] ?? ""} onChange={(e) => setValues({ ...values, [k]: e.target.value })}><option value="" /><option>true</option><option>false</option></select>
            : k === "code" ? <textarea className="field mono" rows={5} value={values[k] ?? ""} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
            : <input className="field" type={p.type === "number" || p.type === "integer" ? "number" : "text"} step="any" required={tool.schema.required?.includes(k)} value={values[k] ?? ""} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />}
        </Field>
      ))}
      <button type="submit" className="btn" disabled={busy}><Icon name="play" size={13} />{busy ? "Calling" : "Call it"}</button>
      {error && <Note tone="bad">{error}</Note>}
      {answer && <div><p className="mb-1 flex items-center gap-2 text-[13px]"><Led on={answer.ok ? "ok" : "bad"} />{answer.ok ? "Answered" : "Failed"} in {ms(answer.ms)}</p><pre className="screen max-h-72 overflow-auto whitespace-pre-wrap break-words px-3 py-2">{answer.result}</pre></div>}
    </form>
  );
}

function AddServer({ onAdded }: { onAdded: () => void }) {
  const [form, setForm] = useState({ name: "", url: "", authEnv: "" });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const add = async () => {
    setState({ busy: true, error: null, done: null });
    try {
      const r = await api<{ tools: number }>("POST", "/api/studio/tools", { name: form.name, url: form.url, authEnv: form.authEnv || null });
      setState({ busy: false, error: null, done: `Added, with ${plural(r.tools, "tool")}` });
      setForm({ name: "", url: "", authEnv: "" });
      onAdded();
    } catch (e) { setState({ busy: false, error: message(e), done: null }); }
  };
  return (
    <form className="faceplate space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <h2 className="wide text-[16px]">Add an MCP server</h2>
      <Field label="Name"><input className="field" required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="URL"><input className="field" type="url" required placeholder="https://example.com/mcp" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
      <Field label="Token variable (optional)" hint="The name of an environment variable that starts with MCP_. Its value is sent as a bearer token and never leaves the server."><input className="field mono" placeholder="MCP_EXAMPLE_TOKEN" pattern="MCP_[A-Z0-9_]+" value={form.authEnv} onChange={(e) => setForm({ ...form, authEnv: e.target.value })} /></Field>
      <button type="submit" className="btn btn-go w-full" disabled={state.busy}>{state.busy ? "Connecting" : "Connect"}</button>
      {state.error && <Note tone="bad">{state.error}</Note>}
      {state.done && <Note tone="plain">{state.done}</Note>}
      <p className="border-t border-edge pt-3 text-[13px] text-ink-2">Servers that run as a local command go in <code className="mono">mcp.json</code> instead, so nobody can start a process from this page.</p>
    </form>
  );
}
