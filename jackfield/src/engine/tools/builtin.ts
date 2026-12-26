import { guardedFetch } from "../net";
import type { Tool } from ".";
import { runJavaScript } from "./sandbox";

const MAX_BYTES = 1_000_000;

async function readPage(url: string, signal: AbortSignal): Promise<string> {
  const response = await guardedFetch(url, { signal, headers: { accept: "text/html, text/plain, application/json", "user-agent": "jackfield" } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  let bytes = 0;
  let body = "";
  const decoder = new TextDecoder();
  for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += part.length;
    body += decoder.decode(part, { stream: true });
    if (bytes > MAX_BYTES) break;
  }
  if (!response.headers.get("content-type")?.includes("html")) return body;
  // shortcut: strips tags instead of extracting the article, swap in a readability library if pages come back noisy
  return body
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)\s*>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

export const BUILTIN: Tool[] = [
  {
    name: "fetch_page",
    description: "Read a public web page or JSON endpoint and return its text.",
    source: "builtin",
    readOnly: true,
    schema: { type: "object", properties: { url: { type: "string", description: "Full http or https URL" } }, required: ["url"], additionalProperties: false },
    run: ({ url }, signal) => readPage(String(url), signal),
  },
  {
    name: "run_javascript",
    description: "Run JavaScript in a sandbox to calculate, sort or transform data. No network or files. Returns console.log output and the last value.",
    source: "builtin",
    readOnly: true,
    schema: { type: "object", properties: { code: { type: "string", description: "The program to run" } }, required: ["code"], additionalProperties: false },
    run: ({ code }) => runJavaScript(String(code)),
  },
  {
    name: "current_time",
    description: "Get the current date, time and weekday in a time zone.",
    source: "builtin",
    readOnly: true,
    schema: { type: "object", properties: { time_zone: { type: "string", description: "IANA name such as Asia/Kolkata. Defaults to UTC" } }, additionalProperties: false },
    run: async ({ time_zone }) => new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "long", timeZone: String(time_zone ?? "UTC") }).format(new Date()),
  },
];
