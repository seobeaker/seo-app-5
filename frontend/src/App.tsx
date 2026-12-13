import { useEffect, useState } from "react";
import { api } from "./api";
import CheckPage from "./components/CheckPage";
import HistoryPage from "./components/HistoryPage";
import { Bot, Flask, History, Sun } from "./components/Icons";
import type { Health } from "./types";

type Route = { view: "check"; id: number | null } | { view: "history" };

function parseHash(): Route {
  const h = window.location.hash.slice(1);
  if (h === "history") return { view: "history" };
  const m = h.match(/^check\/(\d+)$/);
  return { view: "check", id: m ? Number(m[1]) : null };
}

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
  const [route, setRoute] = useState<Route>(parseHash);
  const [lastId, setLastId] = useState<number | null>(null); // the check on screen, so the rail link returns to it

  // Same light / dark switch as the other Search Lab apps (shared localStorage key).
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("sl-theme", theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => { api.health().then(setHealth).catch(() => setHealth(null)); }, []);

  useEffect(() => {
    const on = () => { setRoute(parseHash()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => { if (route.view === "check" && route.id != null) setLastId(route.id); }, [route]);

  const rerun = (url: string) => {
    sessionStorage.setItem("aibv-rerun", url);
    window.location.hash = "check";
    window.dispatchEvent(new Event("aibv-rerun"));
  };

  return (
    <>
      <nav className="rail" aria-label="Main">
        <div className="logo" title="Search Lab"><Flask /></div>
        <a href={lastId != null ? `#check/${lastId}` : "#check"} className={route.view === "check" ? "on" : ""} data-tip="AI bot view" aria-label="AI bot view"><Bot /></a>
        <a href="#history" className={route.view === "history" ? "on" : ""} data-tip="Past checks" aria-label="Past checks"><History /></a>
        <div className="spacer" />
        <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Switch light or dark theme" title="Light / dark"><Sun /></button>
        <div className="avatar">D</div>
      </nav>
      <div className="main" id="top">
        <header className="top">
          <div className="brand">SEARCH LAB<span className="hide-sm">AI Bot View</span></div>
          <div className="topr">
            <span className="chip hide-sm">Engine <b>Crawl4AI{health?.crawl4ai ? ` ${health.crawl4ai}` : ""}</b> · no API keys</span>
          </div>
        </header>
        {route.view === "history"
          ? <HistoryPage onRerun={rerun} />
          : <CheckPage health={health} openId={route.id} />}
      </div>
    </>
  );
}
