"use client";
import { useLayoutEffect, useRef, useState } from "react";

/** Finds every [data-jack] inside a box, so cables can be drawn between them in one overlay. */
export function useJacks() {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<Record<string, { x: number; y: number }>>({});
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => {
      const o = el.getBoundingClientRect();
      setAt(Object.fromEntries([...el.querySelectorAll<HTMLElement>("[data-jack]")].map((j) => {
        const r = j.getBoundingClientRect();
        return [j.dataset.jack!, { x: r.x - o.x + r.width / 2, y: r.y - o.y + r.height / 2 }];
      })));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    document.fonts.ready.then(measure);
    return () => watch.disconnect();
  }, []);
  return { box, at };
}
