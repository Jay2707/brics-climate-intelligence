import { env } from "@/env";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { HttpError } from "./http";

/* The studio is single-tenant: one password for the people who run it.
   With no password it answers requests addressed to localhost, which also stops DNS rebinding. A client
   can send any Host header, so this is only safe while the port itself is bound to loopback. `pnpm dev`,
   `pnpm start` and compose.yaml all do that, and the Docker image keeps the studio locked until a password is set. */

export const SESSION = "jackfield_session";
const WEEK = 7 * 86_400;
const sign = (text: string) => createHmac("sha256", `jackfield:${env.STUDIO_PASSWORD}`).update(text).digest("base64url");
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

export const newSession = () => {
  const expires = String(Math.floor(Date.now() / 1000) + WEEK);
  return { value: `${expires}.${sign(expires)}`, maxAge: WEEK };
};
function allowed(host: string | null, session: string | undefined): boolean {
  if (!env.STUDIO_PASSWORD) return !env.REQUIRE_PASSWORD && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? "");
  const [expires = "", mac = ""] = session?.split(".") ?? [];
  return same(mac, sign(expires)) && Number(expires) > Date.now() / 1000;
}

export function requireStudioApi(req: Request) {
  const session = req.headers.get("cookie")?.match(new RegExp(`${SESSION}=([^;]+)`))?.[1];
  if (!allowed(req.headers.get("host"), session)) {
    throw new HttpError(401, env.STUDIO_PASSWORD ? "Sign in to the studio first" : "Set STUDIO_PASSWORD to use the studio from another machine");
  }
  if (req.method !== "GET") requireSameOrigin(req);
}
/** Another site open in the same browser must not be able to drive the studio. */
export function requireSameOrigin(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  const ok = site ? site === "same-origin" || site === "none" : !origin || new URL(origin).host === req.headers.get("host");
  if (!ok) throw new HttpError(403, "Cross-site request refused");
}
export async function requireStudioPage() {
  if (!allowed((await headers()).get("host"), (await cookies()).get(SESSION)?.value)) redirect("/login");
}

export const newApiKey = () => {
  const key = `jf_${randomBytes(24).toString("base64url")}`;
  return { key, hash: sha256(key), hint: `${key.slice(0, 6)}…${key.slice(-4)}` };
};
export const bearer = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
