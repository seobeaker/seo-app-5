import { useMemo, useState } from "react";
import { botMisses, botReadLines, verdict, type BotLine, type Light } from "../lib/lib";
import type { CheckResult } from "../types";

const LIGHTS: Record<Light, { label: string; color: string; soft: string }> = {
  good: { label: "Good", color: "var(--good)", soft: "var(--good-soft)" },
  check: { label: "Worth a check", color: "var(--warn)", soft: "var(--warn-soft)" },
  problem: { label: "Problem", color: "var(--bad)", soft: "var(--bad-soft)" },
};

/** Plain-language verdict with a traffic light. */
export function VerdictCard({ r }: { r: CheckResult }) {
  const v = verdict(r);
  const L = LIGHTS[v.light];
  return (
    <section className="card verdict" style={{ borderColor: L.color }}>
      <div className="lights" aria-hidden="true">
        {(["problem", "check", "good"] as Light[]).map((k) => (
          <i key={k} style={{ background: k === v.light ? LIGHTS[k].color : "var(--line)" }} />
        ))}
      </div>
      <div>
        <p className="eyebrow" style={{ color: L.color }}>{L.label}</p>
        <h2>{v.title}</h2>
        <p className="vd">{v.detail}</p>
        <p className="vw">{v.why}</p>
        {v.notes.length > 0 && <ul>{v.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </div>
    </section>
  );
}

/** Exactly what a bot that skips JavaScript gets (raw-HTML Markdown), then what it misses. */
export function BotReadsCard({ r }: { r: CheckResult }) {
  const [hideMenus, setHideMenus] = useState(false);
  const lines = useMemo(() => botReadLines(r), [r]);
  const missed = useMemo(() => botMisses(r), [r]);
  const counts = useMemo(() => {
    const w = (pred: (l: BotLine) => boolean) => lines.filter(pred).reduce((n, l) => n + (l.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
    return { main: w((l) => l.kind === "main"), menu: w((l) => l.kind === "menu"), swapped: w((l) => l.swapped) };
  }, [lines]);
  if (!lines.length) return null;
  const shown = lines.filter((l) => !(hideMenus && l.kind === "menu"));
  const out = shown.filter((l, i) => !l.blank || (i > 0 && !shown[i - 1].blank)); // collapse blank runs
  const missedWords = r.diff.words_js_only ?? 0;
  return (
    <section className="card botreads">
      <div className="br-head">
        <div>
          <p className="eyebrow">What the bot reads</p>
          <h2>Exactly what an AI bot gets from this page</h2>
        </div>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, color: "var(--fg-2)" }}>
          <input type="checkbox" checked={hideMenus} onChange={(e) => setHideMenus(e.target.checked)} style={{ accentColor: "var(--blue)" }} /> Hide menus and footers
        </label>
      </div>
      <div className="legend br-legend">
        <span style={{ ["--c" as string]: "var(--fg-3)" }}>Main content · {counts.main.toLocaleString()} words</span>
        <span style={{ ["--c" as string]: "var(--warn)" }}>Menus and footers · {counts.menu.toLocaleString()} words</span>
        {counts.swapped > 0 && <span className="sw-key">Only bots see this (JavaScript replaces it for people) · {counts.swapped.toLocaleString()} words</span>}
      </div>
      <div className="readtext">
        {out.map((l, i) => l.blank ? <div key={i} className="rt-gap" /> : (
          <div key={i} className={`rt ${l.kind === "main" ? "mc" : "menu"}${l.swapped ? " sw" : ""}${l.heading ? ` h${Math.min(l.heading, 3)}` : ""}`}>{l.text}</div>
        ))}
      </div>
      <p className="hint">The page's HTML as downloaded without running JavaScript, turned into text the way an AI crawler or RAG retriever would store it.</p>

      {r.diff.available ? (
        missedWords > 0 ? (
          <div className="missed">
            <p className="sub" style={{ margin: "18px 0 4px" }}>Bots miss this · {missedWords.toLocaleString()} word{missedWords === 1 ? "" : "s"}</p>
            <p className="hint" style={{ margin: "0 0 10px" }}>People see this text, but it only appears after JavaScript runs, so it isn't in what the bot gets above.</p>
            <div className="readtext missed-list">
              {missed.map((b, i) => (
                <div key={i} className="mb">
                  {b.lines.map((l, j) => <div key={j} className={`rt${l.heading ? ` h${Math.min(l.heading, 3)}` : ""}`}>{l.text}</div>)}
                </div>
              ))}
            </div>
          </div>
        ) : <p className="sub" style={{ margin: "18px 0 0", color: "var(--good)" }}>Bots miss nothing: everything a person sees is in the page's HTML.</p>
      ) : (
        <p className="hint" style={{ marginTop: 14 }}>The browser version couldn't be loaded, so we can't list what bots miss. The text above is still exactly what they get.</p>
      )}
    </section>
  );
}
