/* Small fetch helpers. Errors carry the server's own message, which is written for people. */

async function check(res: Response) {
  if (res.ok) return res;
  const { error } = (await res.json().catch(() => ({}))) as { error?: string };
  throw Object.assign(new Error(error ?? `The server answered ${res.status}`), { status: res.status });
}
const send = (method: string, url: string, data?: unknown, signal?: AbortSignal) =>
  fetch(url, { method, signal, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) }).then(check);

export const api = async <T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, data?: unknown): Promise<T> =>
  (await send(method, url, data)).json() as Promise<T>;

/** POST and read the answer as server-sent events. */
export async function* stream<T>(url: string, data: unknown, signal?: AbortSignal): AsyncGenerator<T> {
  const reader = (await send("POST", url, data, signal)).body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) {
      const line = part.split("\n").find((l) => l.startsWith("data: "));
      if (line) yield JSON.parse(line.slice(6)) as T;
    }
  }
}

export const message = (e: unknown) => (e instanceof TypeError ? "Could not reach the server. Check that it is running" : e instanceof Error ? e.message : String(e));
