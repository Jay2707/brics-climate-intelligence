"use client";
import { useEffect, useState } from "react";
import { Button, Icon } from "./bits";

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch { /* private window: keeps for this page only */ }
    setDark(!dark);
  };
  return <Button kind="bare" className="btn-icon" aria-label={dark ? "Use the silver theme" : "Use the black theme"} onClick={flip}><Icon name={dark ? "sun" : "moon"} /></Button>;
}
