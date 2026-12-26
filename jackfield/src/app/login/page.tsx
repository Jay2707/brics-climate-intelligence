import { env } from "@/env";
import { LoginForm } from "@/ui/login-form";
import { Brand } from "@/ui/shell";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <main className="grid min-h-dvh place-items-center bg-well p-4">
      <div className="faceplate w-full max-w-sm p-6 shadow-(--drop)">
        <div className="mb-5"><Brand /></div>
        {env.STUDIO_PASSWORD ? <LoginForm /> : <><h1 className="mb-2 font-semibold">The studio is closed to other machines</h1><p className="text-sm text-ink-2">Set <code className="mono">STUDIO_PASSWORD</code> and restart to sign in from here. Without it, the studio only answers on localhost.</p></>}
      </div>
    </main>
  );
}
