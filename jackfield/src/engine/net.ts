import { env } from "@/env";
import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

const internal = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) internal.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) internal.addSubnet(net, bits, "ipv6");

export function isInternal(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isInternal(mapped);
  return internal.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

const refuse = (host: string) => new Error(`${host} is on a private network. Set ALLOW_PRIVATE_NETWORK=true to allow this`);

// The check runs inside the socket's own DNS lookup, so the address that was checked is the
// address that gets dialled. Checking first and fetching later leaves room for DNS rebinding.
const checkedLookup: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, "", 4);
    if (!env.ALLOW_PRIVATE_NETWORK && found.some((a) => isInternal(a.address))) return done(refuse(host), "", 4);
    if (options.all) (done as unknown as (e: null, a: typeof found) => void)(null, found);
    else done(null, found[0]!.address, found[0]!.family);
  });

const dispatcher = new Agent({ connect: { lookup: checkedLookup } });

/** fetch for URLs that a model or a studio user chose. Refuses private addresses, redirects included. */
export const guardedFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${url.protocol} URLs are not allowed`);
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal) && !env.ALLOW_PRIVATE_NETWORK && isInternal(literal)) throw refuse(literal);
  const response = await undiciFetch(url, { ...(init as object), redirect: "manual", dispatcher });
  const next = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || !next) return response as unknown as Response;
  await response.body?.cancel();
  const hops = ((init as { hops?: number } | undefined)?.hops ?? 0) + 1;
  if (hops > 5) throw new Error("Too many redirects");
  if (init?.body) throw new Error("Refusing to resend a request body to a redirect target");
  const headers = new Headers(init?.headers);
  if (new URL(next, url).origin !== url.origin) headers.delete("authorization");
  return guardedFetch(new URL(next, url), { ...init, headers, hops } as RequestInit);
};
