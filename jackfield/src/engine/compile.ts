import type { ApprovalRequest, NewRunEvent } from "@/core/events";
import { edgeId, flowEdges, isStep, patchedInto, type Flow, type FlowNode, type NodeOf } from "@/core/flow";
import { modelById, type Model } from "@/core/models";
import { render } from "@/core/template";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Annotation, END, interrupt, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import { callModel } from "./call-model";
import { markUsed, recall, recentTurns, rememberTool } from "./memory";
import { openToolbox, type Toolbox } from "./tools";
import { runTool, type Decision } from "./tools/run-tool";

/* Turns a flow into a LangGraph StateGraph.

   An agent becomes two graph nodes, "writer" and "writer.tools", with an edge back. That puts a
   checkpoint between every model turn and every batch of tool calls, so a crash or an approval
   never repeats work that already happened. */

const byKey = <T,>() => Annotation<Record<string, T>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) });

export const RunState = Annotation.Root({
  input: Annotation<string>,
  /** Latest text from each step, and when it was written. */
  outputs: byKey<{ text: string; at: number }>(),
  /** Each agent's own message list. Append only: providers check that history is unchanged. */
  threads: Annotation<Record<string, BaseMessage[]>>({
    reducer: (a, b) => ({ ...a, ...Object.fromEntries(Object.entries(b).map(([k, added]) => [k, [...(a[k] ?? []), ...added]])) }),
    default: () => ({}),
  }),
  visits: byKey<number>(),
  /** Which jack a router or approval last sent the run out of. */
  routes: byKey<string>(),
  clock: Annotation<number>({ reducer: Math.max, default: () => 0 }),
  result: Annotation<string | null>({ reducer: (_, b) => b, default: () => null }),
});
type State = typeof RunState.State;
type Patch = Partial<typeof RunState.Update>;

export type RunContext = {
  runId: string;
  agentId: string;
  conversationId: string;
  signal: AbortSignal;
  emit: (e: NewRunEvent) => Promise<unknown>;
  /** Spend so far, shared by parallel branches and restored on resume. */
  spent: { usd: number };
};
/** What an interrupt asks, and the answer it resumes with, keyed by request id. */
export type Pause = { requests: ApprovalRequest[] };
export type Decisions = Record<string, Decision>;

const toolsNode = (id: string) => `${id}.tools`;

export function compile(flow: Flow, ctx: RunContext, checkpointer: BaseCheckpointSaver) {
  const steps = flow.nodes.filter(isStep);
  const cables = flowEdges(flow);
  const into = (id: string) => cables.filter((e) => e.target === id);
  const outOf = (id: string, port?: string) => cables.filter((e) => e.source === id && (port === undefined || e.sourcePort === port));
  const label = (id: string) => steps.find((n) => n.id === id)!.label;

  /** Text that arrived since this step last ran. One branch reads as is, several get headings. */
  const inbound = (s: State, id: string) => {
    const mine = s.outputs[id]?.at ?? -1;
    const fresh = into(id).filter((e) => {
      const from = s.outputs[e.source];
      return from && from.at >= mine && (s.routes[e.source] === undefined || s.routes[e.source] === e.sourcePort);
    });
    const sources = [...new Set(fresh.map((e) => e.source))];
    if (sources.length === 1) return s.outputs[sources[0]!]!.text;
    return sources.map((src) => `### ${label(src)}\n${s.outputs[src]!.text}`).join("\n\n");
  };
  const scope = (s: State, id: string): Record<string, string> => ({
    input: s.input,
    last: inbound(s, id),
    ...Object.fromEntries(Object.entries(s.outputs).map(([k, v]) => [`nodes.${k}`, v.text])),
  });
  const models = (id: string): Model[] => patchedInto(flow, id, "model").flatMap((m) => modelById(m.config.model) ?? []);
  const visit = (s: State, id: string) => (s.visits[id] ?? 0) + 1;

  async function finish(s: State, n: FlowNode, text: string, port?: string, note?: string): Promise<Patch> {
    await ctx.emit({ type: "node.finished", node: n.id, text, note, cables: outOf(n.id, port).map(edgeId) });
    return {
      outputs: { [n.id]: { text, at: s.clock + 1 } },
      visits: { [n.id]: visit(s, n.id) },
      ...(port ? { routes: { [n.id]: port } } : {}),
      clock: s.clock + 1,
    };
  }
  function guardBudget() {
    if (ctx.spent.usd >= flow.limits.maxUsd) throw new Error(`Stopped at the $${flow.limits.maxUsd} spending limit for one run`);
  }

  // ---- agent ---------------------------------------------------------------------------------

  const toolboxes = new Map<string, Promise<Toolbox>>();
  const toolbox = (n: NodeOf<"agent">) => {
    let box = toolboxes.get(n.id);
    if (!box) {
      const memory = patchedInto(flow, n.id, "memory")[0]?.config;
      box = openToolbox(patchedInto(flow, n.id, "tools"), memory?.write ? [rememberTool(ctx.agentId, ctx.conversationId, memory)] : []);
      toolboxes.set(n.id, box);
    }
    return box;
  };

  /** Messages that open a visit: system and history once, then the rendered prompt each lap. */
  async function open(s: State, n: NodeOf<"agent">, first: boolean): Promise<BaseMessage[]> {
    const memory = patchedInto(flow, n.id, "memory")[0]?.config;
    const vars = scope(s, n.id);
    const prompt = render(n.config.prompt, vars) || vars.last! || s.input;
    if (!first) return [new HumanMessage(prompt)];
    const system = render(n.config.system, vars).trim();
    const hits = memory ? await recall(ctx.agentId, ctx.conversationId, s.input, memory.recall) : [];
    if (memory?.recall) await ctx.emit({ type: "memory.recalled", node: n.id, query: s.input, hits });
    await markUsed(hits);
    // Recalled facts were written by a model from user text, so they go in the user turn, not the system prompt.
    const facts = hits.length ? `Facts remembered from earlier:\n${hits.map((h) => `- ${h.content}`).join("\n")}\n\n` : "";
    return [
      ...(system ? [new SystemMessage(system)] : []),
      ...(memory ? await recentTurns(ctx.agentId, ctx.conversationId, memory.window) : []),
      new HumanMessage(facts + prompt),
    ];
  }

  const agentStep = (n: NodeOf<"agent">) => async (s: State): Promise<Patch> => {
    guardBudget();
    const thread = s.threads[n.id] ?? [];
    const added: BaseMessage[] = [];
    if (!ToolMessage.isInstance(thread.at(-1))) {
      await ctx.emit({ type: "node.started", node: n.id });
      added.push(...(await open(s, n, thread.length === 0)));
    }
    const messages = [...thread, ...added];
    const turn = messages.length - messages.findLastIndex((m) => HumanMessage.isInstance(m));
    const asked = messages.slice(-turn).filter((m) => AIMessage.isInstance(m)).length;
    const { tools } = await toolbox(n);
    const { message, usd } = await callModel({
      node: n.id, call: `${n.id}#${visit(s, n.id)}.${asked + 1}`, candidates: models(n.id), strategy: n.config.strategy,
      messages, tools, allowTools: asked < n.config.maxTurns, signal: ctx.signal, emit: ctx.emit,
    });
    ctx.spent.usd += usd;
    added.push(message);
    if (message.tool_calls?.length) return { threads: { [n.id]: added }, clock: s.clock + 1 };
    return { threads: { [n.id]: added }, ...(await finish(s, n, message.text)) };
  };

  const toolStep = (n: NodeOf<"agent">) => async (s: State): Promise<Patch> => {
    const calls = (s.threads[n.id]!.at(-1) as AIMessage).tool_calls!.map((c) => ({ id: c.id!, name: c.name, args: c.args as Record<string, unknown> }));
    const { tools, policy } = await toolbox(n);
    const ask = calls.filter((c) => policy.get(c.name) === "ask");
    // interrupt() restarts this function when answered, so nothing with an effect may come before it.
    const decisions: Decisions = ask.length
      ? interrupt<Pause, Decisions>({ requests: ask.map((c) => ({ id: c.id, node: n.id, kind: "tool", title: c.name, detail: tools.find((t) => t.name === c.name)?.description ?? "", args: c.args })) })
      : {};
    const results = await Promise.all(calls.map((c) =>
      runTool({ ...ctx, node: n.id }, c, tools.find((t) => t.name === c.name), policy.get(c.name) ?? "ask", decisions[c.id])));
    return { threads: { [n.id]: results }, clock: s.clock + 1 };
  };

  // ---- other steps ---------------------------------------------------------------------------

  const routerStep = (n: NodeOf<"router">) => async (s: State): Promise<Patch> => {
    await ctx.emit({ type: "node.started", node: n.id });
    const text = inbound(s, n.id);
    const { branches, mode } = n.config;
    const lap = visit(s, n.id);
    let chosen = branches.find((b) => b.test === "lap" && lap >= Number(b.value));
    if (!chosen && mode === "rules") chosen = branches.find((b) => b.test === "contains" && text.toLowerCase().includes(b.value.toLowerCase()));
    if (!chosen && mode === "model") {
      guardBudget();
      const options = branches.filter((b) => b.test !== "lap");
      const { message, usd } = await callModel({
        node: n.id, call: `${n.id}#${lap}`, candidates: models(n.id), strategy: "priority", signal: ctx.signal, emit: ctx.emit,
        messages: [
          new SystemMessage(`Sort the user's message into one branch. Reply with the branch id and nothing else.\n\n${options.map((b) => `${b.id}: ${b.value || b.label}`).join("\n")}`),
          new HumanMessage(text),
        ],
        choices: options.map((b) => ({ id: b.id, text: `${b.label} ${b.value}` })),
      });
      ctx.spent.usd += usd;
      const answer: string[] = message.text.toLowerCase().match(/[a-z][a-z0-9_-]*/g) ?? [];
      chosen = options.find((b) => answer.includes(b.id));
    }
    chosen ??= branches.at(-1)!;
    return finish(s, n, text, chosen.id, `${n.label}: ${chosen.label}`);
  };

  const approvalStep = (n: NodeOf<"approval">) => async (s: State): Promise<Patch> => {
    await ctx.emit({ type: "node.started", node: n.id });
    const text = inbound(s, n.id);
    const id = `${n.id}#${visit(s, n.id)}`;
    const decision = interrupt<Pause, Decisions>({ requests: [{ id, node: n.id, kind: "gate", title: render(n.config.question, scope(s, n.id)), detail: text }] })[id]!;
    const passed = decision.note ? `${text}\n\nReviewer's note: ${decision.note}` : text;
    return finish(s, n, passed, decision.approve ? "approved" : "rejected", `${n.label}: ${decision.approve ? "approved" : "rejected"}`);
  };

  // ---- wiring --------------------------------------------------------------------------------

  // Node names come from the flow, which LangGraph's types cannot follow.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const graph = new StateGraph(RunState) as any;
  for (const n of steps) {
    // Deferring makes a step with several inputs wait for every branch still running, however
    // long each is, without hanging on a branch a router never took.
    const options = { defer: into(n.id).length > 1 };
    const targets = [...new Set(outOf(n.id).map((e) => e.target))];
    const go = (s: State) => {
      const next = [...new Set(outOf(n.id, s.routes[n.id]).map((e) => e.target))];
      return next.length ? next : END;
    };
    switch (n.kind) {
      case "input":
        graph.addNode(n.id, async (s: State) => { await ctx.emit({ type: "node.started", node: n.id }); return finish(s, n, s.input); });
        graph.addEdge(START, n.id).addConditionalEdges(n.id, go, [...targets, END]);
        break;
      case "agent":
        graph.addNode(n.id, agentStep(n), options).addNode(toolsNode(n.id), toolStep(n)).addEdge(toolsNode(n.id), n.id);
        graph.addConditionalEdges(n.id, (s: State) => ((s.threads[n.id]?.at(-1) as AIMessage).tool_calls?.length ? toolsNode(n.id) : go(s)), [toolsNode(n.id), ...targets, END]);
        break;
      case "router":
      case "approval":
        graph.addNode(n.id, n.kind === "router" ? routerStep(n) : approvalStep(n), options).addConditionalEdges(n.id, go, [...targets, END]);
        break;
      case "output":
        graph.addNode(n.id, async (s: State) => {
          await ctx.emit({ type: "node.started", node: n.id });
          const text = render(n.config.template, scope(s, n.id));
          return { ...(await finish(s, n, text)), result: text };
        }, options).addEdge(n.id, END);
    }
  }
  return graph.compile({ checkpointer }) as ReturnType<StateGraph<typeof RunState>["compile"]>;
}
