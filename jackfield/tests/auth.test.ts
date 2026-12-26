import { afterEach, expect, test, vi } from "vitest";

const load = async (vars: Record<string, string>) => {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
  return import("@/server/auth");
};
const req = (headers: Record<string, string>, method = "GET") => new Request("http://localhost:3000/api/studio/agents", { method, headers });
afterEach(() => vi.unstubAllEnvs());

test("without a password, only requests to localhost get in", async () => {
  const { requireStudioApi } = await load({ STUDIO_PASSWORD: "" });
  expect(() => requireStudioApi(req({ host: "localhost:3000" }))).not.toThrow();
  for (const host of ["agents.example.com", "localhost.evil.com", "10.0.0.4:3000"]) expect(() => requireStudioApi(req({ host })), host).toThrow();
});

test("REQUIRE_PASSWORD shuts the studio even for a forged localhost Host", async () => {
  const { requireStudioApi } = await load({ STUDIO_PASSWORD: "", REQUIRE_PASSWORD: "true" });
  expect(() => requireStudioApi(req({ host: "localhost:3000" }))).toThrow();
});

test("with a password, only an untampered session gets in", async () => {
  const { requireStudioApi, newSession, SESSION } = await load({ STUDIO_PASSWORD: "correct horse" });
  const { value } = newSession();
  expect(() => requireStudioApi(req({ host: "agents.example.com", cookie: `${SESSION}=${value}` }))).not.toThrow();
  const [expires, mac] = value.split(".");
  for (const cookie of ["", `${SESSION}=${Number(expires) + 1}.${mac}`, `${SESSION}=${expires}.`]) expect(() => requireStudioApi(req({ host: "localhost:3000", cookie })), cookie).toThrow();
});

test("another site cannot send changes with the operator's session", async () => {
  const { requireStudioApi } = await load({ STUDIO_PASSWORD: "" });
  const post = (h: Record<string, string>) => () => requireStudioApi(req({ host: "localhost:3000", ...h }, "POST"));
  expect(post({ "sec-fetch-site": "cross-site" })).toThrow();
  expect(post({ origin: "https://evil.example" })).toThrow();
  expect(post({ "sec-fetch-site": "same-origin" })).not.toThrow();
});
