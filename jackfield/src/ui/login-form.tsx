"use client";
import { useState } from "react";
import { Field, Note } from "./bits";
import { api, message } from "./client";

export function LoginForm() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError(null);
      try { await api("POST", "/api/login", { password }); location.assign("/studio"); } catch (x) { setError(message(x)); setBusy(false); }
    }}>
      <h1 className="font-semibold">Sign in to the studio</h1>
      <Field label="Password"><input className="field" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <Note tone="bad">{error}</Note>}
      <button type="submit" className="btn btn-go w-full" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
    </form>
  );
}
