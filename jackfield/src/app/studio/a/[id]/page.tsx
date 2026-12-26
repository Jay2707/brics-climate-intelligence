import { agents, db, runs } from "@/db";
import { publicAgent, versionsOf } from "@/server/agents";
import { requireStudioPage } from "@/server/auth";
import { configuredProviders } from "@/server/status";
import { Builder } from "@/ui/builder/builder";
import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

export const metadata: Metadata = { title: "Builder" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ run?: string }> };

export default async function Page({ params, searchParams }: Props) {
  await requireStudioPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const [agent] = await db.select().from(agents).where(eq(agents.id, id.data));
  if (!agent) notFound();
  const runId = z.uuid().safeParse((await searchParams).run);
  const [past] = runId.success ? await db.select({ id: runs.id, flow: runs.flow, input: runs.input }).from(runs).where(and(eq(runs.id, runId.data), eq(runs.agentId, agent.id))) : [];
  return <Builder key={past?.id ?? "edit"} agent={publicAgent(agent)} versions={await versionsOf(agent.id)} configured={configuredProviders()} past={past ?? null} />;
}
