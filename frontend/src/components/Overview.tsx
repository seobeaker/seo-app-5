import { useMemo, useState } from "react";
import { botReadLines, verdict, type Light } from "../lib/lib";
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

/** The page as text, the way a bot stores it, with JavaScript-only text and menus/footers marked. */
export function BotReadsCard({ r }: { r: CheckResult }) {
  const [hideMenus, setHideMenus] = useState(false);
  const lines = useMemo(() => botReadLines(r), [r]);
  const words = (k: string) => lines.filter((l) => l.kind === k).reduce((n, l) => n + (l.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
  const counts = useMemo(() => ({ main: words("main"), menu: words("menu"), js: words("js") }), [lines]);
  if (!lines.length) return null;
  const shown = lines.filter((l) => !(hideMenus && l.kind === "menu"));
  // Collapse runs of blank lines.
  const out = shown.filter((l, i) => !l.blank || (i > 0 && !shown[i - 1].blank));
  const fromRaw = !r.markdown.rendered;
  return (
    <section className="card botreads">
      <div className="br-head">
        <div>
          <p className="eyebrow">What the bot reads</p>
          <h2>This page as text, the way an AI bot stores it</h2>
        </div>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, color: "var(--fg-2)" }}>
          <input type="checkbox" checked={hideMenus} onChange={(e) => setHideMenus(e.target.checked)} style={{ accentColor: "var(--blue)" }} /> Hide menus and footers
        </label>
      </div>
      <div className="legend br-legend">
        <span style={{ ["--c" as string]: "var(--fg-3)" }}>Main content · {counts.main.toLocaleString()} words</span>
        {!fromRaw && <span style={{ ["--c" as string]: "var(--violet)" }}>Bots can't see this (added by JavaScript) · {counts.js.toLocaleString()} words</span>}
        <span style={{ ["--c" as string]: "var(--warn)" }}>Menus and footers · {counts.menu.toLocaleString()} words</span>
      </div>
      <div className="readtext">
        {out.map((l, i) => l.blank ? <div key={i} className="rt-gap" /> : (
          <div key={i} className={`rt ${l.kind === "main" ? "mc" : l.kind}${l.heading ? ` h${Math.min(l.heading, 3)}` : ""}`}>{l.text || " "}</div>
        ))}
      </div>
      <p className="hint">{fromRaw
        ? "The browser version couldn't be loaded, so this is the raw HTML only."
        : "Shown as a person sees it, so you can spot what bots miss. Highlighted purple text is not in the HTML that bots download. The Markdown tab has the exact Markdown."}</p>
    </section>
  );
}
