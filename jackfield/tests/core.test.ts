import { foldRun, type ApprovalRequest } from "@/core/events";
import { edgeId, flowSchema, type Flow } from "@/core/flow";
import { costOf, modelById, MODELS } from "@/core/models";
import { difficulty, rank, type RouteInput } from "@/core/routing";
import { STARTERS } from "@/core/starters";
import { refs, render } from "@/core/template";
import { hasErrors, validate } from "@/core/validate";
import { describe, expect, test } from "vitest";

const starter = (id: string): Flow => structuredClone(STARTERS.find((s) => s.id === id)!.flow);
const messages = (f: Flow) => validate(f).map((i) => i.message).join("\n");

describe("starters", () => {
  test.each(STARTERS.map((s) => [s.id, s.flow] as const))("%s is valid and round-trips the schema", (_, flow) => {
    expect(validate(flow)).toEqual([]);
    expect(flowSchema.parse(flow)).toEqual(flow);
  });
});

describe("validate", () => {
  test("an agent with its model unplugged is an error", () => {
    const f = starter("support-desk");
    f.edges = f.edges.filter((e) => e.targetPort !== "model");
    expect(messages(f)).toContain("has no model patched in");
    expect(hasErrors(validate(f))).toBe(true);
  });
  test("a cable between different signals does not fit", () => {
    const f = starter("support-desk");
    const e = { source: "model", sourcePort: "model", target: "support", targetPort: "tools" };
    f.edges.push({ id: edgeId(e), ...e });
    expect(messages(f)).toContain("does not fit its jacks");
  });
  test("a loop with no lap limit is flagged", () => {
    const f = starter("draft-and-critique");
    const router = f.nodes.find((n) => n.kind === "router")!;
    if (router.kind === "router") router.config.branches = router.config.branches.filter((b) => b.test !== "lap");
    f.edges = f.edges.filter((e) => e.sourcePort !== "enough");
    expect(messages(f)).toContain("in a loop with no lap limit");
  });
  test("a template that names a missing step is an error", () => {
    const f = starter("research-desk");
    const editor = f.nodes.find((n) => n.id === "editor")!;
    if (editor.kind === "agent") editor.config.prompt = "{{nodes.gone}}";
    expect(messages(f)).toContain("{{nodes.gone}}");
  });
  test("a step that cannot reach an output is an error, an unreachable one a warning", () => {
    const f = starter("research-desk");
    f.edges = f.edges.filter((e) => e.target !== "brief");
    expect(messages(f)).toContain("never reaches an Output");
    const g = starter("research-desk");
    g.edges = g.edges.filter((e) => !(e.source === "question" && e.target === "skeptic"));
    expect(validate(g)).toMatchObject([{ level: "warning", node: "skeptic" }]);
  });
});

test("templates render known names once and leave typos visible", () => {
  expect(refs("{{input}} {{ nodes.a }} {{input}}")).toEqual(["input", "nodes.a"]);
  expect(render("{{input}} / {{nope}} / {{toString}}", { input: "$& {{nope}}", nope2: "x" })).toBe("$& {{nope}} / {{nope}} / {{toString}}");
});

test("cost counts cached tokens at the cached price and long prompts at the long price", () => {
  const opus = modelById("anthropic/claude-opus-5-6")!;
  expect(costOf(opus, { in: 1_000_000, out: 100_000, cached: 900_000 })).toBeCloseTo(0.1 * 4 + 0.9 * 0.2 + 0.1 * 20);
  const haiku = modelById("anthropic/claude-haiku-5-5")!;
  expect(costOf(haiku, { in: 200_000, out: 0, cached: 0 })).toBeCloseTo(0.2 * 0.5);
  expect(costOf(haiku, { in: 200_000, out: 0, cached: 200_000 })).toBeCloseTo(0.2 * 0.05, 6);
});

describe("routing", () => {
  const pick = (ids: string[], over: Partial<RouteInput>) => rank(ids.map((i) => MODELS.find((m) => m.id === i)!), {
    strategy: "priority", promptTokens: 100, difficulty: 0, configured: () => true, health: () => ({ state: "closed", fails: 0, firstTokenMs: null }), ...over,
  });
  const [opus, sonnet, luna] = ["anthropic/claude-opus-5-6", "anthropic/claude-sonnet-5-6", "openai/gpt-6-luna"] as const;

  test("priority keeps patch order and moves blocked models last, with the reason", () => {
    const r = pick([opus, sonnet, luna], { health: (id) => ({ state: id === opus ? "open" : "closed", fails: 3, firstTokenMs: null }) });
    expect(r.map((x) => x.model)).toEqual([sonnet, luna, opus]);
    expect(r[2]).toMatchObject({ ok: false, why: "circuit open after 3 failures" });
  });
  test("cheapest, fastest and adaptive order by their own signal", () => {
    expect(pick([opus, sonnet, luna], { strategy: "cheapest" })[0]!.model).toBe(luna);
    const speed: Record<string, number> = { [opus]: 900, [sonnet]: 300, [luna]: 500 };
    expect(pick([opus, sonnet, luna], { strategy: "fastest", health: (id) => ({ state: "closed", fails: 0, firstTokenMs: speed[id]! }) })[0]!.model).toBe(sonnet);
    expect(pick([opus, sonnet, luna], { strategy: "adaptive", difficulty: 0.9 })[0]!.model).toBe(opus);
    expect(pick([opus, sonnet, luna], { strategy: "adaptive", difficulty: 0.1 })[0]!.model).toBe(luna);
  });
  test("a prompt too big for a model rules it out", () => {
    expect(pick(["local/default", opus], { promptTokens: 50_000 })[1]).toMatchObject({ model: "local/default", ok: false });
  });
  test("difficulty separates small talk from analysis", () => {
    expect(difficulty("hi, are you open today?", 0)).toBeLessThan(0.34);
    expect(difficulty("Compare these two architectures, analyze the trade-offs and design a migration plan step by step.\n1. a\n2. b\n3. c".repeat(8), 6)).toBeGreaterThan(0.67);
  });
});

test("after an approval, only the step that was answered goes back to running", () => {
  const ask = (id: string, node: string): ApprovalRequest => ({ id, node, kind: "gate", title: "ok?", detail: "" });
  const run = foldRun([
    { at: 0, type: "run.started", input: "hi" },
    { at: 1, type: "run.waiting", approvals: [ask("1", "a"), ask("2", "b")] },
    { at: 2, type: "approval.decided", id: "1", approve: true, note: "" },
    { at: 3, type: "run.resumed", why: "approval" },
  ]);
  expect([run.nodes.a!.status, run.nodes.b!.status]).toEqual(["running", "waiting"]);
});
