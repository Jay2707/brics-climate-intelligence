import { redis } from "@/db/redis";
import { InvalidFlow } from "@/engine/run";
import { z } from "zod";
import { requireStudioApi } from "./auth";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Context = { params: Promise<Record<string, string>> };
type Handler = (req: Request, params: Record<string, string>) => Promise<unknown>;

/** Wrap a handler: plain values become JSON, known errors become their status, the rest a logged 500. */
export const route = (handler: Handler) => async (req: Request, ctx: Context): Promise<Response> => {
  try {
    const value = await handler(req, await ctx.params);
    return value instanceof Response ? value : Response.json(value ?? { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof InvalidFlow) return Response.json({ error: e.message }, { status: 422 });
    if (e instanceof z.ZodError) return Response.json({ error: e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") }, { status: 400 });
    console.error(req.method, new URL(req.url).pathname, e);
    return Response.json({ error: "Something went wrong on the server" }, { status: 500 });
  }
};
export const studio = (handler: Handler) => route(async (req, params) => { requireStudioApi(req); return handler(req, params); });

export async function body<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const text = await req.text();
  if (text.length > 1_000_000) throw new HttpError(413, "Request is too large");
  let data: unknown;
  try { data = JSON.parse(text || "{}"); } catch { throw new HttpError(400, "Body is not valid JSON"); }
  return schema.parse(data);
}

export const uuid = (value: string | undefined) => {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw new HttpError(404, "Not found");
  return id.data;
};

export async function limit(key: string, perMinute: number) {
  const window = `limit:${key}:${Math.floor(Date.now() / 60_000)}`;
  const [[, count]] = (await redis.multi().incr(window).expire(window, 120).exec()) as [[null, number], unknown];
  if (count > perMinute) throw new HttpError(429, "Too many requests. Try again in a minute");
}

/** Server-sent events from a generator. Null is a heartbeat, which also reveals closed tabs. */
export function sse(source: (signal: AbortSignal) => AsyncIterable<{ id?: string; data: unknown } | null>, req: Request): Response {
  const stop = new AbortController();
  req.signal.addEventListener("abort", () => stop.abort(), { once: true });
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const item of source(stop.signal)) {
          if (stop.signal.aborted) break;
          controller.enqueue(encoder.encode(item ? `${item.id ? `id: ${item.id}\n` : ""}data: ${JSON.stringify(item.data)}\n\n` : ": still here\n\n"));
        }
        controller.close();
      } catch (e) {
        if (stop.signal.aborted) return;
        console.error("stream failed", e);
        controller.error(e);
      }
    },
    cancel: () => stop.abort(),
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
}
