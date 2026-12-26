"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { JackArt } from "./bits";
import { ThemeToggle } from "./theme";

const NAV = [["/studio", "Agents"], ["/studio/playground", "Playground"], ["/studio/models", "Models"], ["/studio/tools", "Tools"], ["/studio/runs", "Runs"]] as const;

export const Brand = ({ href = "/" }: { href?: string }) => (
  <Link href={href} className="wide flex items-center gap-2 text-[18px]"><JackArt signal="flow" size={22} />Jackfield</Link>
);

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <>
      <a href="#main" className="btn absolute -top-20 left-3 z-50 focus:top-3">Skip to content</a>
      <header className="border-b border-edge bg-plate">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:px-6">
          <Brand />
          <nav aria-label="Studio" className="order-last -mx-2 flex w-[calc(100%+1rem)] overflow-x-auto sm:order-none sm:mx-0 sm:w-auto">
            {NAV.map(([href, label]) => {
              const here = path === href;
              return <Link key={href} href={href} aria-current={here ? "page" : undefined} className={`whitespace-nowrap border-b-[3px] px-2.5 py-2 text-sm font-semibold ${here ? "border-flow" : "border-transparent text-ink-2 hover:text-ink"}`}>{label}</Link>;
            })}
          </nav>
          <div className="ml-auto"><ThemeToggle /></div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[1240px] px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
export const Title = ({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><h1 className="wide text-[28px] leading-tight">{children}</h1>{aside}</div>
);
