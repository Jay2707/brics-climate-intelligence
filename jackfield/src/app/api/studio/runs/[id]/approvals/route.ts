import { decide } from "@/engine/run";
import { body, HttpError, studio, uuid } from "@/server/http";
import { z } from "zod";

export const POST = studio(async (req, p) => {
  const { id, approve, note } = await body(req, z.object({ id: z.string().max(200), approve: z.boolean(), note: z.string().max(2000).default("") }));
  if (!(await decide(uuid(p.id), id, approve, note))) throw new HttpError(409, "This was already answered");
});
