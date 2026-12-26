import { flowSchema } from "@/core/flow";
import { STARTERS } from "@/core/starters";
import { createAgent, publicAgent } from "@/server/agents";
import { body, HttpError, studio } from "@/server/http";
import { z } from "zod";

export const POST = studio(async (req) => {
  const input = await body(req, z.object({ name: z.string().trim().min(1).max(60), description: z.string().max(300).default(""), starter: z.string().optional(), flow: flowSchema.optional() }));
  const flow = input.flow ?? STARTERS.find((s) => s.id === input.starter)?.flow;
  if (!flow) throw new HttpError(400, "Pick a starter or send a flow");
  return publicAgent(await createAgent(input.name, input.description, flow));
});
