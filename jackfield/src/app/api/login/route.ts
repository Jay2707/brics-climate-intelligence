import { env } from "@/env";
import { newSession, requireSameOrigin, same, SESSION } from "@/server/auth";
import { body, HttpError, limit, route } from "@/server/http";
import { cookies } from "next/headers";
import { z } from "zod";

export const POST = route(async (req) => {
  requireSameOrigin(req);
  await limit("login", 20);
  const { password } = await body(req, z.object({ password: z.string().max(500) }));
  if (!env.STUDIO_PASSWORD || !same(password, env.STUDIO_PASSWORD)) throw new HttpError(401, "That password is not right");
  const { value, maxAge } = newSession();
  (await cookies()).set(SESSION, value, { httpOnly: true, sameSite: "lax", secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https", maxAge, path: "/" });
});
