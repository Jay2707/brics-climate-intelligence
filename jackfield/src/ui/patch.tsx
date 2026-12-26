import type { Signal } from "@/core/flow";

/* The pure half of cables: colours, geometry and plugs. Usable from server components. */

export const SIGNAL: Record<Signal, { color: string; dark: string }> = {
  flow: { color: "#ff6a1f", dark: "#a83e08" },
  model: { color: "#3e7bff", dark: "#1c479f" },
  tools: { color: "#f0be1b", dark: "#93710a" },
  memory: { color: "#2bb673", dark: "#14693f" },
};

/** One end of a cable: where the jack is, and which way the plug points out of it. */
export type End = { x: number; y: number; dx: number; dy: number };
export type Vec = { x: number; y: number };
const BOOT = 15;

/** How far a cable hangs at rest. Cables that run backwards hang under the modules they pass. */
export function hang(a: End, b: End): Vec {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (a.dy || b.dy) return { x: 0, y: Math.min(26, length * 0.07) };
  return { x: 0, y: b.x < a.x ? 300 + length * 0.08 : Math.min(110, 14 + length * 0.16) };
}

export function cablePath(a: End, b: End, belly: Vec = hang(a, b)): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const reach = Math.min(150, Math.max(16, length * 0.3));
  const from = { x: a.x + a.dx * BOOT, y: a.y + a.dy * BOOT };
  const to = { x: b.x + b.dx * BOOT, y: b.y + b.dy * BOOT };
  const n = (v: number) => v.toFixed(1);
  return `M${n(from.x)} ${n(from.y)}C${n(from.x + a.dx * reach + belly.x)} ${n(from.y + a.dy * reach + belly.y)} ${n(to.x + b.dx * reach + belly.x)} ${n(to.y + b.dy * reach + belly.y)} ${n(to.x)} ${n(to.y)}`;
}

/** The plug: a coloured sleeve with a dark grip, pointing out of the jack. */
export function Plug({ at, signal }: { at: End; signal: Signal }) {
  const angle = (Math.atan2(at.dy, at.dx) * 180) / Math.PI;
  const { color, dark } = SIGNAL[signal];
  return (
    <g transform={`translate(${at.x} ${at.y}) rotate(${angle})`}>
      <circle r="5.5" fill="#0c0e10" />
      <rect x="-1" y="-6" width="17" height="12" rx="2.5" fill={color} stroke={dark} />
      <path d="M4 -5v10M7.5 -5v10M11 -5v10" stroke={dark} strokeWidth="1.4" opacity="0.7" />
      <rect x="0" y="-4.6" width="15" height="2.2" rx="1" fill="#fff" opacity="0.35" />
    </g>
  );
}
