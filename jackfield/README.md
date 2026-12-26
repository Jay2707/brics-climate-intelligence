# Jackfield

**Swap the model. Keep the agent.**

An open-source agent builder that works like a modular synth. Models, tools and memory are modules. You connect them
with patch cables, watch every step of a run, and deploy with one click.

![A run in Jackfield: the agent looks up an order, waits for approval, issues the refund, and the run is replayed](docs/images/demo.webp)

## Run it

You need Docker. You do not need an API key.

```bash
docker compose up
```

Open <http://localhost:3000>. Four example agents are ready to run. Without a key they use a built-in dry run, which
calls the real tools but no model. To use real models, copy `.env.example` to `.env` and add a key.

## What it does

| | |
| --- | --- |
| **Visual builder** | Drag modules, plug cables, undo anything. Agents, routers, approval gates, loops and parallel branches. |
| **Swap models** | Move a cable from Claude to OpenAI, Gemini or a local model. Plug in several and choose how they are ranked. If one goes down, the next answers. |
| **Tools** | Any MCP server, plus a sandbox for JavaScript. Each tool can run by itself or ask you first. |
| **Playground** | Send one prompt to four models side by side and compare speed and cost. See why a memory was recalled. |
| **Replay** | Drag the timeline back to see what each agent knew at any moment. |
| **Deploy** | One click gives you a REST API and an MCP server. One switch adds a public chat page. Roll back to any version. |

![The builder after a run in which the first model was down](docs/images/builder.webp)

## Why it is interesting to read

- **Kill a worker in the middle of a run and the run finishes.** Runs are owned by a lease in Postgres, with a checkpoint between every model turn and every batch of tools. [A test](tests/runs.test.ts) does it with `SIGKILL`.
- **Tools that change things are never called twice.** Each call is written to a journal first. If a crash leaves the outcome unknown, the model is told so.
- **Agents can change provider mid-conversation**, although each provider signs its own turns.
- **Live view, history and replay are the same code**: one reducer over one list of events.
- **An agent can use another agent as a tool**, because each deployed agent is an MCP server.

[How it works](docs/architecture.md) explains the decisions and the known limits.

## Call a deployed agent

```bash
curl http://localhost:3000/api/v1/agents/support-desk/runs \
  -H "Authorization: Bearer $JACKFIELD_KEY" \
  -H "Content-Type: application/json" \
  -d '{"input": "Where is order A-1043?"}'
```

`"mode"` can be `wait` (the default), `stream` for server-sent events, or `async` to poll later. The MCP endpoint is
`/api/mcp/<agent>` with the same key.

## Develop

Node 22 and pnpm.

```bash
docker compose -f compose.yaml -f compose.dev.yaml up -d postgres redis
```

```bash
pnpm install && pnpm db:migrate && pnpm dev
```

The tests need a second database, which they migrate themselves:

```bash
docker compose exec postgres createdb -U jackfield jackfield_test
```

```bash
pnpm check && pnpm test
```

```
src/core     flow format, validation, routing, events. No I/O, shared with the browser
src/engine   compiler, run ownership, models, tools, memory, MCP
src/worker   takes runs off the queue
src/server   auth, API keys, deployment
src/app      pages and API routes
src/ui       the studio and the landing page
```

## Put it on a server

Set a password first. Without one, a proxy can leave the studio open to everyone.

```bash
echo "STUDIO_PASSWORD=$(openssl rand -hex 24)" >> .env && docker compose up -d
```

Then put HTTPS in front of it. [Caddy](https://caddyserver.com) does that in one line:

```bash
caddy reverse-proxy --from agents.example.com --to 127.0.0.1:3000
```

Add workers when you need them:

```bash
docker compose up -d --scale worker=4
```

## Add things

- **An MCP server over HTTP:** use the form on the Tools page.
- **An MCP server that runs as a command:** add it to `mcp.json`, in the usual format.
- **Another Jackfield agent, as a tool:** paste the MCP snippet from its Deploy panel into `mcp.json`. In Docker, the host is `web:3000`.
- **A model:** one line in `src/core/models.ts`.

Built with Next.js, LangGraph, MCP, PostgreSQL, Redis, React Flow and Docker. [MIT licensed](LICENSE).
