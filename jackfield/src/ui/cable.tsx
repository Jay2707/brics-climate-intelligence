"use client";
import type { Signal } from "@/core/flow";
import { useLayoutEffect, useRef } from "react";
import { cablePath, hang, Plug, SIGNAL, type End, type Vec } from "./patch";

type Props = { a: End; b: End; signal: Signal; busy?: boolean; dim?: boolean; loose?: boolean };

/** A patch cable that hangs, and swings when one of its ends moves. */
export function Cable({ a, b, signal, busy, dim, loose }: Props) {
  const lines = useRef<SVGGElement>(null);
  const swing = useRef({ belly: hang(a, b), speed: { x: 0, y: 0 }, mid: null as Vec | null, frame: 0 });

  useLayoutEffect(() => {
    const s = swing.current;
    const draw = () => {
      const d = cablePath(a, b, s.belly);
      for (const p of lines.current?.children ?? []) p.setAttribute("d", d);
    };
    const rest = hang(a, b);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const moved = s.mid ? { x: mid.x - s.mid.x, y: mid.y - s.mid.y } : { x: 0, y: 0 };
    s.mid = mid;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { s.belly = rest; draw(); return; }
    // The middle of the cable lags behind its ends, then a damped spring brings it back.
    const lag = (v: number) => Math.max(-90, Math.min(90, v * 0.7));
    s.belly = { x: s.belly.x - lag(moved.x), y: s.belly.y - lag(moved.y) };
    draw();
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      let still = true;
      for (const k of ["x", "y"] as const) {
        s.speed[k] += ((rest[k] - s.belly[k]) * 210 - s.speed[k] * 13) * dt;
        s.belly[k] += s.speed[k] * dt;
        if (Math.abs(rest[k] - s.belly[k]) > 0.3 || Math.abs(s.speed[k]) > 4) still = false;
      }
      if (still) { s.belly = { ...rest }; s.speed = { x: 0, y: 0 }; }
      draw();
      if (!still) s.frame = requestAnimationFrame(step);
    };
    s.frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(s.frame);
  }, [a.x, a.y, a.dx, a.dy, b.x, b.y, b.dx, b.dy]); // eslint-disable-line react-hooks/exhaustive-deps

  const d = cablePath(a, b);
  const { color, dark } = SIGNAL[signal];
  return (
    <g className="cable" opacity={dim ? 0.4 : 1}>
      <g ref={lines}>
        <path d={d} stroke="#000" strokeOpacity="0.35" strokeWidth="8" transform="translate(2 7)" />
        <path d={d} stroke={dark} strokeWidth="8" />
        <path d={d} stroke={color} strokeWidth="5.6" />
        <path d={d} stroke="#fff" strokeOpacity="0.4" strokeWidth="1.3" transform="translate(-0.6 -1.5)" />
        {busy && <path d={d} className="cable-pulse" stroke="#fff" strokeWidth="6" />}
      </g>
      <Plug at={a} signal={signal} />
      {!loose && <Plug at={b} signal={signal} />}
      {loose && <circle cx={b.x} cy={b.y} r="7" fill={color} stroke={dark} strokeWidth="2" />}
    </g>
  );
}
