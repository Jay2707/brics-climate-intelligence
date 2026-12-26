import type { Signal } from "@/core/flow";
import type { ComponentProps, ReactNode } from "react";
import { SIGNAL } from "./patch";

const ICONS = {
  play: "M7 4.5v15l12-7.5z",
  stop: "M6 6h12v12H6z",
  undo: "M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4",
  redo: "m16 5 4 4-4 4M20 9H10a5 5 0 0 0 0 10h4",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  close: "m6 6 12 12M18 6 6 18",
  check: "m5 12.5 4.5 4.5L19 7.5",
  copy: "M9 9h10v11H9zM5 15V4h10",
  up: "m6 14 6-6 6 6",
  down: "m6 10 6 6 6-6",
  right: "m10 6 6 6-6 6",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={name === "play" || name === "stop" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

export type LedState = "off" | "run" | "ok" | "wait" | "bad";
export const Led = ({ on }: { on: LedState }) => <span className="led" data-on={on} aria-hidden="true" />;

/** A socket. Circle for the run, square for models, triangle for tools, diamond for memory. */
export function JackArt({ signal, size = 24 }: { signal: Signal; size?: number }) {
  const { color, dark } = SIGNAL[signal];
  const collar = { fill: color, stroke: dark, strokeWidth: 1.2, strokeLinejoin: "round" as const, className: "jack-ring" };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {signal === "flow" && <circle cx="12" cy="12" r="10.5" {...collar} />}
      {signal === "model" && <rect x="1.8" y="1.8" width="20.4" height="20.4" rx="2" {...collar} />}
      {signal === "tools" && <path d="M12 -2.6 25.2 20.6H-1.2z" {...collar} />}
      {signal === "memory" && <path d="M12 -2.4 26.4 12 12 26.4 -2.4 12z" {...collar} />}
      <circle cx="12" cy="12.4" r="6.6" fill="var(--metal)" stroke="rgb(0 0 0 / 0.45)" strokeWidth="0.8" />
      <circle cx="12" cy="12.4" r="4.1" fill="var(--hole)" />
    </svg>
  );
}

export const Screw = ({ className = "" }: { className?: string }) => (
  <svg width="9" height="9" viewBox="0 0 10 10" className={`absolute ${className}`} aria-hidden="true">
    <circle cx="5" cy="5" r="4.4" fill="var(--metal)" stroke="rgb(0 0 0 / 0.4)" strokeWidth="0.7" />
    <path d="M2.4 6.6 7.6 3.4" stroke="rgb(0 0 0 / 0.55)" strokeWidth="1.3" />
  </svg>
);
export const Screws = () => (<><Screw className="left-1.5 top-1.5" /><Screw className="right-1.5 top-1.5" /><Screw className="bottom-1.5 left-1.5" /><Screw className="bottom-1.5 right-1.5" /></>);

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[13px] text-ink-2">{hint}</span>}
    </label>
  );
}

export function Toggle({ label, checked, onChange, hint, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-3 py-1">
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden="true" className="relative mt-0.5 h-[18px] w-8 flex-none rounded-[3px] border border-edge-2 bg-plate-2 shadow-[inset_0_1px_3px_rgb(0_0_0/0.35)] transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-3 after:w-3 after:rounded-[2px] after:border after:border-black/40 after:bg-(--metal-hi) after:transition-transform peer-checked:bg-flow peer-checked:after:translate-x-3.5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-model peer-disabled:opacity-50" />
      <span className="min-w-0"><span className="block text-sm font-medium">{label}</span>{hint && <span className="block text-[13px] text-ink-2">{hint}</span>}</span>
    </label>
  );
}

/** A row of mutually exclusive choices, as radio buttons. */
export function Choice<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="inline-flex rounded-[3px] border border-edge-2 bg-plate-2 p-0.5">
      {options.map((o) => (
        <label key={o.value} className="relative">
          <input type="radio" name={name} className="peer sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
          <span className="block rounded-[2px] px-2.5 py-1 text-[13px] font-medium text-ink-2 peer-checked:bg-plate-hi peer-checked:text-ink peer-checked:shadow-[0_1px_2px_rgb(0_0_0/0.3)] peer-focus-visible:outline-2 peer-focus-visible:outline-model">{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export const Button = ({ kind, className = "", ...p }: ComponentProps<"button"> & { kind?: "go" | "bare" }) =>
  <button type="button" {...p} className={`btn ${kind ? `btn-${kind}` : ""} ${className}`} />;

export const Note = ({ tone, children }: { tone: "bad" | "warn" | "plain"; children: ReactNode }) => (
  <div role={tone === "bad" ? "alert" : undefined} className={`border-l-4 bg-plate-hi/60 px-3 py-2 text-sm ${tone === "bad" ? "border-bad" : tone === "warn" ? "border-tools" : "border-edge-2"}`}>{children}</div>
);
