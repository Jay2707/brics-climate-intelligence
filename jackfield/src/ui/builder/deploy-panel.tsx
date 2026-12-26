"use client";
import type { Flow } from "@/core/flow";
import type { StudioAgent } from "@/server/agents";
import { useEffect, useState } from "react";
import { Button, Choice, Field, Icon, Led, Note, Toggle } from "../bits";
import { api, message } from "../client";
import { ago } from "../format";
import type { StudioTool } from "../types";

export type Version = { number: number; note: string; createdAt: string | Date };

/** What a stranger could make this agent do once its chat page is open. */
function exposure(flow: Flow, tools: StudioTool[] | null): string[] {
  const out: string[] = [];
  for (const n of flow.nodes) {
    if (n.kind === "tools") {
      const from = tools?.find((t) => t.id === n.config.source)?.tools;
      const loose = n.config.tools.filter((t) => t.policy === "auto" && from?.find((x) => x.name === t.name)?.readOnly === false).map((t) => t.name);
      if (loose.length) out.push(`${loose.join(", ")} can change things and runs without asking.`);
    }
    if (n.kind === "memory" && n.config.write && n.config.scope === "agent") out.push(`${n.label} lets any visitor add facts that every other visitor will hear.`);
  }
  return out;
}

export function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Button className="btn-icon" aria-label={done ? "Copied" : label} onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}><Icon name={done ? "check" : "copy"} /></Button>;
}

type Props = {
  agent: StudioAgent; setAgent: (a: StudioAgent) => void; versions: Version[]; setVersions: (v: Version[]) => void;
  flow: Flow; tools: StudioTool[] | null; blocked: string | null; flush: () => Promise<void>; onLoad: (flow: Flow, number: number) => void;
};

export function DeployPanel({ agent, setAgent, versions, setVersions, flow, tools, blocked, flush, onLoad }: Props) {
  const [note, setNote] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"curl" | "mcp">("curl");
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(location.origin), []);

  const act = async (work: () => Promise<{ agent: StudioAgent; key: string | null }>) => {
    setBusy(true); setError(null);
    try { const r = await work(); setAgent(r.agent); if (r.key) setKey(r.key); }
    catch (e) { setError(message(e)); }
    setBusy(false);
  };
  const url = `/api/studio/agents/${agent.id}/deploy`;
  const change = (patch: object) => act(() => api("PATCH", url, patch));
  const deploy = () => act(async () => {
    await flush();
    const r = await api<{ agent: StudioAgent; version: number; key: string | null }>("POST", url, { note });
    setVersions([{ number: r.version, note, createdAt: new Date() }, ...versions]);
    setNote("");
    return r;
  });

  const live = agent.liveVersion !== null;
  const shown = key ?? "YOUR_API_KEY";
  const snippet = tab === "curl"
    ? `curl ${origin}/api/v1/agents/${agent.slug}/runs \\\n  -H "Authorization: Bearer ${shown}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"input": "Hello"}'`
    : JSON.stringify({ mcpServers: { [agent.slug]: { type: "http", url: `${origin}/api/mcp/${agent.slug}`, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2);
  const risks = exposure(flow, tools);

  return (
    <div className="space-y-5 p-4">
      <div>
        <p className="mb-3 flex items-center gap-2 font-semibold"><Led on={live ? "ok" : "off"} />{live ? `Version ${agent.liveVersion} is live` : versions.length ? "Offline" : "Not deployed yet"}</p>
        <Field label="What changed"><input className="field" maxLength={200} value={note} placeholder={versions.length ? "" : "First version"} onChange={(e) => setNote(e.target.value)} /></Field>
        <Button kind="go" className="mt-2.5 w-full" disabled={busy || !!blocked} onClick={deploy}>{busy ? "Working" : `Deploy version ${(versions[0]?.number ?? 0) + 1}`}</Button>
      </div>
      {blocked && <Note tone="warn">{blocked}</Note>}
      {error && <Note tone="bad">{error}</Note>}
      {agent.publicChat && live && risks.map((r) => <Note key={r} tone="warn">The chat page is public, and {r}</Note>)}

      {key && (
        <section className="border-2 border-memory bg-plate-hi p-3">
          <h3 className="mb-1 font-semibold">API key</h3>
          <p className="mb-2 text-sm text-ink-2">Copy it now. Only a hash is stored, so it cannot be shown again.</p>
          <div className="flex gap-2"><code className="screen min-w-0 flex-1 truncate px-2.5 py-2">{key}</code><Copy text={key} label="Copy API key" /></div>
        </section>
      )}

      {live && (
        <>
          <section>
            <h3 className="mb-1.5 text-[13px] font-semibold">Chat page</h3>
            <Toggle label="Anyone with the link can use it" hint="Their messages run on your model keys." checked={agent.publicChat} disabled={busy} onChange={(publicChat) => change({ publicChat })} />
            {agent.publicChat && <a className="btn mt-2 w-full" href={`/a/${agent.slug}`} target="_blank" rel="noreferrer"><Icon name="open" />Open chat page</a>}
          </section>
          <section>
            <div className="mb-2 flex items-center justify-between"><Choice name="Connect with" value={tab} options={[{ value: "curl", label: "API" }, { value: "mcp", label: "MCP" }]} onChange={setTab} /><Copy text={snippet} label="Copy snippet" /></div>
            <pre className="screen overflow-x-auto px-3 py-2.5">{snippet}</pre>
            <p className="mt-2 flex items-center justify-between text-[13px] text-ink-2"><span>Key <code className="mono">{agent.apiKeyHint}</code></span><Button kind="bare" disabled={busy} onClick={() => confirm("Make a new key? The current one stops working at once.") && change({ rotateKey: true })}>Replace key</Button></p>
          </section>
        </>
      )}

      {versions.length > 0 && (
        <section>
          <h3 className="mb-1.5 text-[13px] font-semibold">Versions</h3>
          <ul className="rule border-y border-edge">{versions.map((v) => (
            <li key={v.number} className="flex items-center gap-2 py-1.5 text-sm">
              <Led on={v.number === agent.liveVersion ? "ok" : "off"} /><span className="mono w-7">v{v.number}</span>
              <span className="min-w-0 flex-1"><span className="block truncate">{v.note || "No note"}</span><span className="text-[12px] text-ink-2">{ago(v.createdAt)}</span></span>
              <Button kind="bare" disabled={busy} onClick={async () => { try { onLoad((await api<{ flow: Flow }>("GET", `/api/studio/agents/${agent.id}/versions/${v.number}`)).flow, v.number); } catch (e) { setError(message(e)); } }}>Edit</Button>
              {v.number !== agent.liveVersion && <Button kind="bare" disabled={busy} onClick={() => change({ liveVersion: v.number })}>Go live</Button>}
            </li>
          ))}</ul>
          {live && <Button kind="bare" className="mt-1" disabled={busy} onClick={() => change({ liveVersion: null })}>Take offline</Button>}
        </section>
      )}
    </div>
  );
}
