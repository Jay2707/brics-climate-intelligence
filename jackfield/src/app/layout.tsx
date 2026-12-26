import type { Metadata, Viewport } from "next";
import "./globals.css";

/** Runs before first paint, so the page never flashes the wrong theme. */
const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");document.documentElement.dataset.theme=t||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}catch(e){document.documentElement.dataset.theme="light"}`;

export const metadata: Metadata = {
  title: { default: "Jackfield, an open-source agent builder", template: "%s | Jackfield" },
  description: "Patch AI agents together like a synth. Swap models by moving a cable, watch every step, deploy with one click.",
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#e3e6e7" }, { media: "(prefers-color-scheme: dark)", color: "#272b2f" }] };

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>{children}</body>
    </html>
  );
}
