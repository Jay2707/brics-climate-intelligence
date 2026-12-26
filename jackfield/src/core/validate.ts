import { canPatch, flowEdges, isStep, patchedInto, portsOf, type Flow } from "./flow";
import { modelById } from "./models";
import { refs } from "./template";

export type Issue = { level: "error" | "warning"; node?: string; message: string };

/** Everything that would make a run fail or surprise its author. Runs on every edit in the
 *  canvas and again on the server before a run or a deploy. */
export function validate(flow: Flow): Issue[] {
  const issues: Issue[] = [];
  const error = (message: string, node?: string) => issues.push({ level: "error", message, node });
  const warn = (message: string, node?: string) => issues.push({ level: "warning", message, node });

  const ids = new Set<string>();
  for (const n of flow.nodes) {
    if (ids.has(n.id)) error(`Two modules share the id "${n.id}"`, n.id);
    ids.add(n.id);
  }
  for (const e of flow.edges) {
    if (!canPatch({ ...flow, edges: flow.edges.filter((x) => x !== e) }, e)) error(`Cable from ${e.source} to ${e.target} does not fit its jacks`, e.source);
  }
  if (issues.length) return issues; // the graph below assumes sound wiring

  const steps = flow.nodes.filter(isStep);
  const inputs = steps.filter((n) => n.kind === "input");
  const outputs = steps.filter((n) => n.kind === "output");
  if (inputs.length !== 1) error(inputs.length ? "Keep one Input module" : "Add an Input module");
  if (!outputs.length) error("Add an Output module");

  const cables = flowEdges(flow);
  const walk = (from: string[], dir: "source" | "target") => {
    const other = dir === "source" ? "target" : "source";
    const seen = new Set(from);
    for (const id of seen) for (const e of cables) if (e[dir] === id) seen.add(e[other]);
    return seen;
  };
  const reachable = walk(inputs.map((n) => n.id), "source");
  const finishes = walk(outputs.map((n) => n.id), "target");

  for (const n of steps) {
    if (inputs.length === 1 && !reachable.has(n.id)) warn(`${n.label} is not patched to the Input, so it never runs`, n.id);
    else if (outputs.length && !finishes.has(n.id)) error(`${n.label} never reaches an Output`, n.id);
    else if (n.kind !== "output") {
      for (const p of portsOf(n).out) {
        if (!cables.some((e) => e.source === n.id && e.sourcePort === p.id)) warn(`${n.label}: "${p.label}" is unpatched, so the run ends there`, n.id);
      }
    }
  }

  for (const n of flow.nodes) {
    if (n.kind === "agent" || (n.kind === "router" && n.config.mode === "model")) {
      if (!patchedInto(flow, n.id, "model").length) error(`${n.label} has no model patched in`, n.id);
    }
    if (n.kind === "model" && !modelById(n.config.model)) error(`Unknown model "${n.config.model}"`, n.id);
    if (n.kind === "tools" && !n.config.tools.length) warn(`${n.label} has no tools switched on`, n.id);
    if (n.kind === "agent") {
      const names = patchedInto(flow, n.id, "tools").flatMap((t) => t.config.tools.map((x) => x.name));
      const twice = names.find((x, i) => names.indexOf(x) !== i);
      if (twice) error(`${n.label} gets two tools named "${twice}"`, n.id);
    }
    if (n.kind === "router") {
      const { branches } = n.config;
      if (branches.at(-1)!.test !== "else" || branches.filter((b) => b.test === "else").length !== 1) error(`${n.label} needs exactly one "otherwise" branch, in last place`, n.id);
      if (new Set(branches.map((b) => b.id)).size !== branches.length) error(`${n.label} has two branches with the same id`, n.id);
      for (const b of branches) {
        if (b.test === "lap" && !(Number(b.value) >= 1)) error(`${n.label}: "${b.label}" needs a lap number of 1 or more`, n.id);
        if (b.test === "contains" && !b.value.trim()) error(`${n.label}: "${b.label}" has nothing to look for`, n.id);
      }
    }
    const templates = n.kind === "agent" ? [n.config.system, n.config.prompt] : n.kind === "output" ? [n.config.template] : n.kind === "approval" ? [n.config.question] : [];
    for (const ref of templates.flatMap(refs)) {
      const ok = ref === "input" || ref === "last" || (ref.startsWith("nodes.") && steps.some((s) => s.id === ref.slice(6)));
      if (!ok) error(`${n.label} uses {{${ref}}}, which does not exist`, n.id);
    }
  }

  // A loop needs a way out that does not depend on what a model says.
  const downstream = new Map(steps.map((n) => [n.id, walk([n.id], "source")]));
  const looping = steps.filter((n) => cables.some((e) => e.target === n.id && downstream.get(n.id)!.has(e.source)));
  for (const n of looping) {
    const loop = looping.filter((s) => downstream.get(n.id)!.has(s.id) && downstream.get(s.id)!.has(n.id));
    if (loop.some((s) => s.kind === "router" && s.config.branches.some((b) => b.test === "lap"))) continue;
    warn(`${n.label} is in a loop with no lap limit. The run stops at ${flow.limits.maxSteps} steps`, n.id);
    break;
  }
  return issues;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === "error");
