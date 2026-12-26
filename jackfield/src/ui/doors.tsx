"use client";
import { useState } from "react";
import { Copy } from "./builder/deploy-panel";
import { Choice } from "./bits";

const DOORS = {
  api: ["REST API", `curl https://your-host/api/v1/agents/support-desk/runs \\
  -H "Authorization: Bearer $JACKFIELD_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"input": "Where is order A-1043?", "mode": "stream"}'`],
  mcp: ["MCP server", `{
  "mcpServers": {
    "support-desk": {
      "type": "http",
      "url": "https://your-host/api/mcp/support-desk",
      "headers": { "Authorization": "Bearer \${JACKFIELD_KEY}" }
    }
  }
}`],
  chat: ["Chat page", "https://your-host/a/support-desk"],
} as const;

export function Doors() {
  const [door, setDoor] = useState<keyof typeof DOORS>("api");
  const [, code] = DOORS[door];
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3"><Choice name="Way in" value={door} onChange={setDoor} options={(Object.keys(DOORS) as (keyof typeof DOORS)[]).map((d) => ({ value: d, label: DOORS[d][0] }))} /><Copy text={code} label="Copy" /></div>
      <pre className="screen min-h-52 overflow-x-auto px-4 py-3.5 !text-[12.5px]">{code}</pre>
    </div>
  );
}
