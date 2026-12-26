import { portsOf, type Flow, type FlowNode, type Signal } from "@/core/flow";
import { cablePath, SIGNAL, type End } from "./patch";

/* A small drawing of a patch, for lists. Sizes match the real modules closely enough to recognise. */

const WIDTH: Record<FlowNode["kind"], number> = { input: 224, agent: 296, router: 224, approval: 232, output: 224, model: 196, tools: 208, memory: 196 };
const heightOf = (n: FlowNode): number => {
  switch (n.kind) {
    case "agent": return 206;
    case "router": return 60 + n.config.branches.length * 33 + (n.config.mode === "model" ? 38 : 0);
    case "approval": return 184;
    case "tools": return 66 + Math.max(1, n.config.tools.length) * 26;
    case "model": case "memory": return 114;
    default: return 152;
  }
};
function jackAt(n: FlowNode, port: string): End & { signal: Signal } {
  const { x, y } = n.position;
  const ports = portsOf(n);
  const at = (dx: number, dy: number, ax: number, ay: number, signal: Signal) => ({ x: x + ax, y: y + ay, dx, dy, signal });
  const out = ports.out.findIndex((p) => p.id === port);
  if (n.kind === "model" || n.kind === "tools" || n.kind === "memory") return at(0, -1, 28, 34, n.kind);
  if (out >= 0) return at(1, 0, WIDTH[n.kind] - 28, ports.out.length > 1 ? heightOf(n) - (n.kind === "router" && n.config.mode === "model" ? 44 : 8) - (ports.out.length - out - 0.5) * 33 : 34, "flow");
  if (port === "in") return at(-1, 0, 28, 34, "flow");
  const i = ["model", "tools", "memory"].indexOf(port);
  return at(0, 1, n.kind === "agent" ? 46 + i * 68 : 28, heightOf(n) - 22, port as Signal);
}

export function PatchPreview({ flow, className = "" }: { flow: Flow; className?: string }) {
  if (!flow.nodes.length) return <div className={className} />;
  const x0 = Math.min(...flow.nodes.map((n) => n.position.x)), y0 = Math.min(...flow.nodes.map((n) => n.position.y));
  const x1 = Math.max(...flow.nodes.map((n) => n.position.x + WIDTH[n.kind])), y1 = Math.max(...flow.nodes.map((n) => n.position.y + heightOf(n)));
  return (
    <svg viewBox={`${x0 - 40} ${y0 - 40} ${x1 - x0 + 80} ${y1 - y0 + 80}`} className={className} aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      {flow.nodes.map((n) => {
        const w = WIDTH[n.kind], h = heightOf(n);
        return (
          <g key={n.id} transform={`translate(${n.position.x} ${n.position.y})`}>
            <rect width={w} height={h} rx="5" fill="var(--plate)" stroke="var(--edge)" strokeWidth="2" />
            <rect x="54" y="20" width={w * 0.38} height="13" rx="3" fill="var(--ink)" opacity="0.75" />
            <rect x="54" y="40" width={w * 0.2} height="8" rx="3" fill="var(--ink)" opacity="0.3" />
            {(n.kind === "agent" || n.kind === "input" || n.kind === "output" || n.kind === "model" || n.kind === "approval") && <rect x="16" y="62" width={w - 32} height={n.kind === "model" ? 38 : n.kind === "approval" ? 44 : 78} rx="3" fill="#14181b" />}
          </g>
        );
      })}
      {flow.edges.map((e) => {
        const s = flow.nodes.find((n) => n.id === e.source), t = flow.nodes.find((n) => n.id === e.target);
        if (!s || !t) return null;
        const a = jackAt(s, e.sourcePort), b = jackAt(t, e.targetPort);
        const d = cablePath(a, b);
        const { color, dark } = SIGNAL[a.signal];
        return <g key={e.id} fill="none" strokeLinecap="round"><path d={d} stroke={dark} strokeWidth="15" /><path d={d} stroke={color} strokeWidth="10" />{[a, b].map((p, i) => <circle key={i} cx={p.x + p.dx * 6} cy={p.y + p.dy * 6} r="12" fill={color} stroke={dark} strokeWidth="3" />)}</g>;
      })}
    </svg>
  );
}
