import { requireStudioPage } from "@/server/auth";
import { Title } from "@/ui/shell";
import { ToolShelf } from "@/ui/tool-shelf";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Tools" };

export default async function Page() {
  await requireStudioPage();
  return <><Title>Tools</Title><ToolShelf /></>;
}
