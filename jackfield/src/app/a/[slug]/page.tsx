import { liveAgent } from "@/server/agents";
import { Chat } from "@/ui/chat";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

type Props = { params: Promise<{ slug: string }> };
const find = cache(async (slug: string) => {
  const live = await liveAgent(slug);
  return live?.agent.publicChat ? live : notFound();
});
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => {
  const { agent } = await find((await params).slug);
  return { title: agent.name, description: agent.description };
};

export default async function Page({ params }: Props) {
  const { agent, flow } = await find((await params).slug);
  return <Chat slug={agent.slug} name={agent.name} description={agent.description} sample={flow.nodes.find((n) => n.kind === "input")?.config.sample ?? ""} />;
}
