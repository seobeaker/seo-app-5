import { useEffect, useState } from "react";
import { api } from "./api";
import CheckPage from "./components/CheckPage";
import { Bot, Flask, Moon, Sun } from "./components/Icons";
import type { Health } from "./types";

function initialTheme(): "light" | "dark" {
  try {
    const t = localStorage.getItem("sl-theme");
    if (t === "light" || t === "dark") return t;
  } catch { /* storage blocked */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const [theme, setTheme] = useState(initialTheme);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("sl-theme", theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => { api.health().then(setHealth).catch(() => setHealth(null)); }, []);

  return (
    <>
      <nav className="rail" aria-label="Main">
        <div className="logo" title="Search Lab"><Flask /></div>
        <a href="#" className="on" data-tip="AI bot view" aria-label="AI bot view"><Bot /></a>
        <div className="spacer" />
        <div className="avatar">D</div>
      </nav>
      <div className="main" id="top">
        <header className="top">
          <div className="brand">SEARCH LAB<span className="hide-sm">AI Bot View</span></div>
          <div className="topr">
            <span className="chip hide-sm">Engine <b>Crawl4AI{health?.crawl4ai ? ` ${health.crawl4ai}` : ""}</b> · no API keys</span>
            <button className="iconbtn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              title="Switch light / dark" aria-label="Switch light or dark theme">{theme === "dark" ? <Sun /> : <Moon />}</button>
          </div>
        </header>
        <CheckPage health={health} />
      </div>
    </>
  );
}
