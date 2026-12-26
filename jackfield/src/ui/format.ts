export const usd = (v: number) => (v === 0 ? "$0" : v < 0.01 ? `$${v.toFixed(4)}` : v < 100 ? `$${v.toFixed(2)}` : `$${Math.round(v).toLocaleString("en-US")}`);
export const ms = (v: number) => (v < 1000 ? `${Math.round(v)} ms` : v < 60_000 ? `${(v / 1000).toFixed(1)} s` : `${Math.floor(v / 60_000)} min ${Math.round((v % 60_000) / 1000)} s`);
export const count = (v: number) => (v < 1000 ? String(v) : v < 1e6 ? `${+(v / 1000).toFixed(v < 10_000 ? 1 : 0)}K` : `${+(v / 1e6).toFixed(1)}M`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function ago(when: string | Date) {
  const s = (Date.now() - new Date(when).getTime()) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : s < 86_400 * 30 ? `${plural(Math.floor(s / 86_400), "day")} ago` : new Date(when).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
