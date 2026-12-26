import { edgeId, type Flow, type FlowEdge, type FlowNode, type Kind, type NodeOf } from "./flow";

/* Starter patches. Each one shows a different way to orchestrate agents. */

type Cable = `${string}.${string} > ${string}.${string}`;
const cable = (text: Cable): FlowEdge => {
  const [a, b] = text.split(" > ") as [string, string];
  const [source, sourcePort] = a.split(".") as [string, string];
  const [target, targetPort] = b.split(".") as [string, string];
  const e = { source, sourcePort, target, targetPort };
  return { id: edgeId(e), ...e };
};
const mod = <K extends Kind>(kind: K, id: string, label: string, x: number, y: number, config: NodeOf<K>["config"]) => ({ kind, id, label, position: { x, y }, config }) as FlowNode;
const dry = (id: string, x: number, y: number) => mod("model", id, "Dry run", x, y, { model: "sim/dry-run" });
const limits = { maxSteps: 50, maxUsd: 0.5 };

export type Starter = { id: string; name: string; pattern: string; description: string; flow: Flow };

export const STARTERS: Starter[] = [
  {
    id: "support-desk",
    name: "Support desk",
    pattern: "Tools with a human gate",
    description: "Looks up orders and policies over MCP on its own. Pauses for a person before it refunds anything.",
    flow: {
      limits,
      nodes: [
        mod("input", "ask", "Customer message", 0, 120, { sample: "My order A-1042 arrived with a cracked lid. I'd like a refund, please." }),
        mod("agent", "support", "Support agent", 320, 40, {
          system: "You are the support agent for a coffee equipment shop.\nLook up the order and the relevant policy before you answer. If the policy allows a refund, issue it for the full order amount.\nBe warm and brief. Never promise something a tool has not confirmed.",
          prompt: "{{input}}", strategy: "priority", maxTurns: 8,
        }),
        mod("output", "reply", "Reply", 720, 120, { template: "{{last}}" }),
        dry("model", 220, 460),
        mod("tools", "helpdesk", "Helpdesk tools", 440, 460, { source: "helpdesk", tools: [{ name: "lookup_order", policy: "auto" }, { name: "search_policies", policy: "auto" }, { name: "issue_refund", policy: "ask" }] }),
        mod("memory", "memory", "Conversation", 680, 460, { window: 20, recall: 4, write: false, scope: "conversation" }),
      ],
      edges: ["ask.out > support.in", "support.out > reply.in", "model.model > support.model", "helpdesk.tools > support.tools", "memory.memory > support.memory"].map((c) => cable(c as Cable)),
    },
  },
  {
    id: "research-desk",
    name: "Research desk",
    pattern: "Parallel branches, then a join",
    description: "Two analysts argue opposite sides at the same time. An editor waits for both and writes the brief.",
    flow: {
      limits,
      nodes: [
        mod("input", "question", "Question", 0, 180, { sample: "Should a five-person startup run its own Postgres or use a managed service?" }),
        mod("agent", "advocate", "Case for", 300, 0, { system: "Make the strongest honest case in favour of the idea in the question. Five points at most. Say what evidence would change your mind.", prompt: "{{input}}", strategy: "priority", maxTurns: 6 }),
        mod("agent", "skeptic", "Case against", 300, 330, { system: "Make the strongest honest case against the idea in the question. Five points at most. Name hidden costs and failure modes.", prompt: "{{input}}", strategy: "priority", maxTurns: 6 }),
        mod("agent", "editor", "Editor", 700, 150, { system: "Write a one-page brief for a busy decision maker. Open with the recommendation. Then the two best points on each side, and what to check first.", prompt: "Question: {{input}}\n\nFor:\n{{nodes.advocate}}\n\nAgainst:\n{{nodes.skeptic}}", strategy: "priority", maxTurns: 4 }),
        mod("output", "brief", "Brief", 1080, 210, { template: "{{last}}" }),
        dry("model", 520, 640),
      ],
      edges: ["question.out > advocate.in", "question.out > skeptic.in", "advocate.out > editor.in", "skeptic.out > editor.in", "editor.out > brief.in", "model.model > advocate.model", "model.model > skeptic.model", "model.model > editor.model"].map((c) => cable(c as Cable)),
    },
  },
  {
    id: "draft-and-critique",
    name: "Draft and critique",
    pattern: "A loop with a lap limit",
    description: "A writer drafts and a critic sends it back until it passes, or until the third lap.",
    flow: {
      limits,
      nodes: [
        mod("input", "brief", "Brief", 0, 140, { sample: "Announce to customers that we are ending support for Internet Explorer." }),
        mod("agent", "writer", "Writer", 280, 60, { system: "Write what the brief asks for in plain, specific language, under 150 words. When you get notes, revise the draft and return only the new draft.", prompt: "{{last}}", strategy: "priority", maxTurns: 4 }),
        mod("agent", "critic", "Critic", 660, 60, { system: "Judge the draft against the brief: accurate, specific, no filler. If it is ready, reply with PASS on the first line. Otherwise give at most three concrete notes.", prompt: "Brief: {{input}}\n\nDraft:\n{{nodes.writer}}", strategy: "priority", maxTurns: 4 }),
        mod("router", "verdict", "Verdict", 1040, 110, { mode: "rules", branches: [{ id: "ready", label: "Passed", test: "contains", value: "PASS" }, { id: "enough", label: "Third lap", test: "lap", value: "3" }, { id: "again", label: "Otherwise", test: "else", value: "" }] }),
        mod("output", "final", "Final draft", 1340, 60, { template: "{{nodes.writer}}" }),
        dry("model", 520, 460),
      ],
      edges: ["brief.out > writer.in", "writer.out > critic.in", "critic.out > verdict.in", "verdict.ready > final.in", "verdict.enough > final.in", "verdict.again > writer.in", "model.model > writer.model", "model.model > critic.model"].map((c) => cable(c as Cable)),
    },
  },
  {
    id: "triage",
    name: "Triage with failover",
    pattern: "Model router and model fallback",
    description: "Sorts each message to a specialist. The first model is down on purpose, so you can watch the run move to the next one.",
    flow: {
      limits,
      nodes: [
        mod("input", "message", "Message", 0, 200, { sample: "The app crashes with error 500 every time I export a report." }),
        mod("router", "sort", "Sort", 260, 160, { mode: "model", branches: [{ id: "bug", label: "Bug report", test: "contains", value: "Something is broken, crashes or shows an error" }, { id: "billing", label: "Billing", test: "contains", value: "Invoices, payments, charges, plan changes" }, { id: "other", label: "Anything else", test: "else", value: "Everything that fits nowhere else" }] }),
        mod("agent", "engineer", "Engineer", 640, 0, { system: "You triage bug reports. Restate the problem, list the likely causes in order, and ask for the one detail that would narrow it down most.", prompt: "{{input}}", strategy: "adaptive", maxTurns: 4 }),
        mod("agent", "accounts", "Accounts", 640, 340, { system: "You handle billing questions. Be exact about amounts and dates, and say what happens next.", prompt: "{{input}}", strategy: "cheapest", maxTurns: 4 }),
        mod("output", "answer", "Answer", 1040, 240, { template: "{{last}}" }),
        mod("model", "first", "First choice", 300, 660, { model: "sim/outage" }),
        mod("model", "second", "Fallback", 560, 660, { model: "sim/dry-run" }),
      ],
      edges: ["message.out > sort.in", "sort.bug > engineer.in", "sort.billing > accounts.in", "sort.other > answer.in", "engineer.out > answer.in", "accounts.out > answer.in", "first.model > sort.model", "second.model > sort.model", "first.model > engineer.model", "second.model > engineer.model", "second.model > accounts.model"].map((c) => cable(c as Cable)),
    },
  },
];
