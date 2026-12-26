# How Jackfield works

```mermaid
flowchart LR
  subgraph Clients
    S[Studio] & A[REST clients] & M[MCP clients] & C[Chat page]
  end
  S & A & M & C --> W[Next.js server]
  W -- "insert run" --> P[(PostgreSQL)]
  W -- "wake up" --> R[(Redis)]
  R --> K1[Worker] & K2[Worker]
  K1 & K2 -- "lease, checkpoints, events" --> P
  K1 & K2 -- "live events" --> R
  R -- "server-sent events" --> W
  K1 & K2 --> L[Claude, OpenAI, Gemini, local]
  K1 & K2 --> T[MCP servers and sandbox]
```

**Postgres holds the truth, Redis makes it fast.** Runs, checkpoints, approvals, the tool journal and every
event are rows in Postgres. Redis carries wake-ups, live event streams, model health and rate limits. A test
wipes Redis in the middle of a run, and the run still finishes.

## From patch to graph

A patch is JSON: modules and cables ([`core/flow.ts`](../src/core/flow.ts)). It is validated in the browser and
again on the server by the same code ([`core/validate.ts`](../src/core/validate.ts)), then compiled to a LangGraph
`StateGraph` ([`engine/compile.ts`](../src/engine/compile.ts)).

An agent becomes two graph nodes, one for the model turn and one for its tool calls, with an edge back:

```mermaid
flowchart LR
  I[Input] --> M["agent<br/>(one model turn)"]
  M -- "wants tools" --> T["agent.tools<br/>(one batch of calls)"]
  T --> M
  M -- "has an answer" --> O[Output]
```

That one split does a lot of work. LangGraph saves a checkpoint between graph nodes, so there is one between
every model turn and every batch of tools. A crash repeats at most one model call, and an approval can wait for
days without holding a worker.

- **Parallel branches** join on a node that waits for all of them.
- **Loops** need a way out. The validator warns about a loop with no lap limit, and each run has a step limit and a spending limit.

## Who owns a run

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: a worker takes the lease
  running --> waiting: a tool or gate needs approval
  waiting --> running: a person answers
  running --> queued: the lease runs out
  running --> done
  running --> failed
  running --> cancelled
  waiting --> cancelled
```

A worker claims a run with a 10 second lease in Postgres and keeps renewing it. If the worker dies, a sweeper in
another worker puts the run back in the queue. Each claim raises the run's epoch, and a worker with an old epoch
can no longer write, so a worker that was only frozen cannot come back and corrupt the run
([`engine/run.ts`](../src/engine/run.ts)).

There is no job queue library. The state of a run has to live in Postgres anyway, and a second copy in a queue is
a second thing that can disagree.

## One list of events

Everything a run does is appended to one list ([`core/events.ts`](../src/core/events.ts)). One reducer folds that
list into what you see. The live canvas, the trace, run history and replay all use the same reducer, so dragging the
playhead back folds fewer events.

## Tool calls

Every call takes the same six stages, whatever its source ([`engine/tools/run-tool.ts`](../src/engine/tools/run-tool.ts)):

| Stage | What it does |
| --- | --- |
| Validate | Checks the arguments against the tool's JSON Schema |
| Approve | Waits for a person if the tool is set to ask |
| Journal | Writes the call to Postgres before it happens |
| Rate limit | 60 calls a minute per tool and agent, across all workers |
| Execute | Runs it over MCP or in the sandbox, for at most 30 seconds |
| Clip | Shortens long results |

A failure at any stage is returned to the model as a result it can read. It does not end the run.

**After a crash**, a finished call is answered from the journal. A read that was cut off runs again. A call that
changes something and was cut off is never repeated, because nobody can know if it took effect. The model is told
exactly that and can check.

`run_javascript` runs in QuickJS compiled to WebAssembly, with a memory limit, a time limit and no network or files.

## Choosing a model

Several models plugged into one agent become candidates. [`core/routing.ts`](../src/core/routing.ts) is a pure
function that sorts them by patch order, price, measured latency or the difficulty of the prompt, and gives a reason
for each. The run panel shows those reasons.

A model that fails three times in a row rests for 30 seconds, for all workers. If a call fails before the first
token, the next model takes over. If it fails halfway, the half-written text is thrown away first.

**Changing provider in the middle of a conversation** needs care, because each provider signs or shapes its own
turns. Turns from the same provider go back exactly as they came. Turns from another one are restated as plain text
([`engine/call-model.ts`](../src/engine/call-model.ts)).

## Memory

Recent turns are sent word for word. Lasting facts are found with Postgres full-text search and ranked by three
visible parts: words in common (60%), importance (25%) and age (15%). The playground draws all three. A fact learned
in one conversation is never recalled in another unless it was saved as shared.

## Safety

- The studio needs a password unless its port is bound to this machine. On its own, the Docker image keeps the studio locked until you set one.
- API keys are stored as hashes and shown once.
- Tools and MCP servers cannot reach private addresses. The check happens on the resolved address at connect time, so a DNS name that changes its answer does not get through.
- Local-command MCP servers come only from `mcp.json`. The studio can add HTTP servers but cannot start a process.
- The chat page is off until you switch it on, and it never shows prompts, tool calls or error details.

## Known limits

- One team per installation. There are no user accounts.
- Memory search matches words, not meaning. `pgvector` would fit behind the same `recall` function.
- Prompt difficulty is a simple heuristic on length and wording.
- Provider adapters are tested against replies in each provider's documented format, not against the live APIs.
- Prices are a table in [`core/models.ts`](../src/core/models.ts), and you update it by hand.
