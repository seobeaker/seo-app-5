import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { botSummary, listNames, pathOf, secs, topSchema, validUrl, verdict } from "../lib/lib";
import type { CheckResult, Health } from "../types";
import { Ban, Check, Clock, History, Play, Warn } from "./Icons";
import { BotReadsCard, VerdictCard } from "./Overview";
import Results from "./Results";

const STEPS = [
  { label: "Fetch raw HTML, no JavaScript", at: 0 },
  { label: "Read robots.txt and response headers", at: 1.5 },
  { label: "Render in a headless browser and wait for the page to settle", at: 2.5 },
  { label: "Convert both versions to Markdown and compare", at: 999 },
  { label: "Find structured data", at: 999 },
];

function Loading({ url, t }: { url: string; t: number }) {
  // The API answers once, at the end. Steps advance on typical timings so you can see what is running.
  const current = STEPS.findIndex((_s, i) => t < (STEPS[i + 1]?.at ?? Infinity));
  return (
    <section className="card state" aria-live="polite">
      <p className="eyebrow" style={{ color: "var(--blue)" }}>Running</p>
      <h1 style={{ fontSize: 20 }}>Checking {pathOf(url)}</h1>
      <div className="steps">
        {STEPS.map((s, i) => (
          <div key={s.label} className={`step ${i < current ? "done" : i === current ? "run" : ""}`}>
            <span className="ic">{i < current && <Check />}</span>{s.label}
            {i === current && <small>{t.toFixed(0)} s</small>}
          </div>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 14 }}>Most pages take 5 to 15 seconds. A slow page can take up to about a minute.</p>
      <div style={{ display: "grid", gap: 10, marginTop: 22, maxWidth: 900 }}>
        <div className="skel" style={{ width: "60%" }} /><div className="skel" style={{ width: "90%" }} /><div className="skel" style={{ width: "75%" }} />
      </div>
    </section>
  );
}

function Problem({ r, onTab, onRetry }: { r: CheckResult; onTab: (t: string) => void; onRetry: () => void }) {
  const robotsLine = r.robots.readable
    ? "robots.txt was readable, so the AI-bot access check still ran"
    : `robots.txt could not be read: ${r.robots.reason}`;
  if (r.state === "blocked") {
    return (
      <section className="card state">
        <div className="errbox">
          <div className="badge" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}><Ban /></div>
          <div>
            <p className="eyebrow" style={{ color: "var(--bad)" }}>Blocked · HTTP {r.raw.status ?? "–"}</p>
            <h2>The site refused our crawler</h2>
            <p>{new URL(r.final_url).host} answered with {r.raw.blocked} instead of the content. AI crawlers that come from data-centre IPs will very likely get the same page.</p>
            <ul>
              <li>Raw HTML: {r.raw.status}, {r.raw.bytes.toLocaleString()} bytes, {r.diff.words_raw} words of page text</li>
              <li>Rendered: {r.rendered.ok && !r.rendered.blocked ? "the browser got through, results below" : r.rendered.error ?? r.rendered.blocked ?? "did not get through"}</li>
              <li>{robotsLine}</li>
            </ul>
            <div className="acts">
              <button className="ghost" onClick={() => onTab("bots")}>View AI-bot access results</button>
              <button className="ghost" onClick={() => onTab("raw")}>See the challenge page HTML</button>
              <button className="ghost" onClick={onRetry}>Try again</button>
            </div>
          </div>
        </div>
      </section>
    );
  }
  if (r.state === "timeout" || r.state === "partial") {
    const timeout = r.state === "timeout";
    return (
      <section className="card state">
        <div className="errbox">
          <div className="badge" style={{ background: "var(--warn-soft)", color: "var(--warn)" }}>{timeout ? <Clock /> : <Warn />}</div>
          <div>
            <p className="eyebrow" style={{ color: "var(--warn)" }}>Partial result · {timeout ? "render timed out" : "render failed"}</p>
            <h2>{timeout ? `The page didn't finish loading in ${r.settings.render_timeout_s} seconds` : "The browser render didn't work"}</h2>
            <p>
              {r.raw.html ? `The raw HTML came back (${r.raw.status}, ${secs(r.raw.elapsed)}), so you can still see what an AI crawler gets. ` : ""}
              Rendered HTML, the Diff and anything “only after JS” are missing.
            </p>
            <ul>
              <li>Browser: {r.rendered.error ?? r.rendered.blocked}{r.rendered.attempts > 1 ? " (tried twice)" : ""}</li>
              <li>Raw HTML, Page facts, Schema (raw only) and AI-bot access are ready below</li>
              {!r.robots.readable && <li>{robotsLine}</li>}
            </ul>
            <div className="acts">
              <button className="ghost" onClick={() => onTab("raw")}>Open partial results</button>
              <button className="ghost" onClick={onRetry}>Try again</button>
            </div>
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="card state">
      <div className="errbox">
        <div className="badge" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}><Warn /></div>
        <div>
          <p className="eyebrow" style={{ color: "var(--bad)" }}>Couldn't check this page</p>
          <h2>Neither the raw fetch nor the browser got the page</h2>
          <ul>
            <li>Raw fetch: {r.raw.error ?? `HTTP ${r.raw.status}`}</li>
            <li>Browser: {r.rendered.error ?? "failed"}</li>
            <li>{robotsLine}</li>
          </ul>
          <div className="acts"><button className="ghost" onClick={() => onTab("bots")}>View AI-bot access results</button><button className="ghost" onClick={onRetry}>Try again</button></div>
        </div>
      </div>
    </section>
  );
}

function Summary({ r }: { r: CheckResult }) {
  const d = r.diff;
  const pct = d.pct_js_only;
  const bots = botSummary(r);
  const heads = r.facts.headings ?? [];
  const inRaw = heads.filter((h) => h.in_raw).length;
  const top = topSchema(r.schema.items);
  const jsTypes = top.filter((i) => i.found === "js_only");
  const fr = r.facts.raw as CheckResult["facts"]["raw"] & { canonical?: string | null };
  const redirects = Math.max(0, r.raw.redirects.length - 1);
  const canon = fr?.canonical ? new URL(fr.canonical, r.final_url).href : null;
  const idx = r.facts.index;
  const nos = (r.facts.rendered ?? fr)?.nosnippet_elements ?? 0;
  const rawWords = d.words_in_both ?? d.words_raw;

  return (
    <section className="card">
      <div className="summary">
        <div className="headline">
          {pct != null ? (
            <>
              <div className="big" style={pct < 5 ? { color: "var(--good)" } : undefined}>{Math.round(pct)}%</div>
              <h2>of this page's text only appears after JavaScript runs</h2>
              <p>A browser shows {d.words_rendered!.toLocaleString()} words once JavaScript has run. An AI crawler that reads only the raw HTML gets {rawWords.toLocaleString()} of them
                {(d.words_js_only ?? 0) > 0 ? `, and misses the ${d.words_js_only!.toLocaleString()} that JavaScript adds.` : ", which is all of them."}</p>
              {(d.words_removed ?? 0) > 0 && (
                <p className="hint" style={{ margin: "6px 0 0" }}>
                  The raw HTML also has {d.words_removed!.toLocaleString()} word{d.words_removed === 1 ? "" : "s"} that the browser version doesn't, because JavaScript swaps {d.words_removed === 1 ? "it" : "them"} out
                  {removedSamples(d).length > 0 && <>, for example {removedSamples(d).map((x, i) => <span key={i}>{i > 0 && ", "}<q>{x}</q></span>)}</>}.
                  {" "}Crawlers that skip JavaScript still read {d.words_removed === 1 ? "it" : "them"}. See the Diff tab.
                </p>
              )}
              <div className="bar"><i style={{ width: `${100 - pct}%`, background: "var(--blue)" }} /><i style={{ width: `${pct}%`, background: "var(--violet)" }} /></div>
              <div className="legend">
                <span style={{ ["--c" as string]: "var(--blue)" }}>What a bot gets · {rawWords.toLocaleString()} words</span>
                <span style={{ ["--c" as string]: "var(--violet)" }}>Only a person sees (added by JavaScript) · {(d.words_js_only ?? 0).toLocaleString()} words</span>
              </div>
            </>
          ) : (
            <>
              <div className="big" style={{ color: "var(--fg-3)" }}>–</div>
              <h2>The JavaScript share couldn't be measured</h2>
              <p>The browser render is missing, so only the raw HTML ({d.words_raw.toLocaleString()} words) was checked.</p>
            </>
          )}
        </div>
        <div className="tiles">
          <div className="tile"><div className="k">Status</div>
            <div className="v">{r.raw.status ?? "–"} {redirects > 0 && <span className="tag warn">{redirects} redirect{redirects > 1 ? "s" : ""}</span>}
              {r.raw.blocked && <span className="tag bad">Blocked</span>}</div>
            <div className="s">{!canon ? "No canonical tag" : canon === r.final_url ? "Final URL is the canonical" : "Canonical points to another URL"}</div></div>
          <div className="tile"><div className="k">AI bots allowed</div>
            {bots.unknown ? (
              <><div className="v">Unknown <span className="tag warn">robots.txt</span></div><div className="s">{r.robots.reason}</div></>
            ) : (
              <><div className="v">{bots.allowed} of {bots.total}</div>
                <div className="s">{bots.blocked.length ? `${listNames(bots.blocked.map((b) => b.name))} blocked` : r.robots.no_file ? "No robots.txt, so all allowed" : "None blocked for this URL"}</div></>
            )}</div>
          <div className="tile"><div className="k">Index signals</div>
            <div className="v">{idx?.summary ?? "–"} {idx?.noindex && <span className="tag bad">noindex</span>}</div>
            <div className="s">{idx?.nosnippet ? "nosnippet is set" : "No nosnippet"}{nos ? `. ${nos} element${nos > 1 ? "s" : ""} with data-nosnippet` : ""}</div></div>
          <div className="tile"><div className="k">Headings a bot gets</div>
            <div className="v">{r.facts.rendered ? `${inRaw} of ${heads.length}` : heads.length}</div>
            <div className="s">{!r.facts.rendered ? "Rendered headings not available" : heads.length === 0 ? "No headings found" : inRaw === heads.length ? "Bots get every heading" : `${heads.length - inRaw} added by JavaScript, bots miss ${heads.length - inRaw === 1 ? "it" : "them"}`}</div></div>
          <div className="tile"><div className="k">Schema types</div>
            <div className="v">{top.length} {jsTypes.length > 0 && <span className="tag js">{jsTypes.length} only after JS</span>}</div>
            <div className="s">{top.length === 0 ? "No structured data found" : jsTypes.length ? `${listNames([...new Set(jsTypes.map((t) => t.type))])} need${jsTypes.length > 1 ? "" : "s"} JavaScript` : "All visible to bots"}</div></div>
          <div className="tile"><div className="k">Size</div>
            <div className="v">{kbs(r.raw.bytes)} → {r.rendered.bytes ? kbs(r.rendered.bytes) : "–"}</div>
            <div className="s">What a bot gets → what a person sees</div></div>
        </div>
      </div>
      <div className="metaline">
        <span>Checked {new Date(r.checked_at).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <span>Bot fetch {secs(r.raw.elapsed)} · Browser load {secs(r.rendered.elapsed)}{r.rendered.attempts > 1 ? " (2 tries)" : ""}</span>
        <span className="mono" style={{ fontFamily: "inherit" }}>{r.final_url !== r.url ? `Final URL ${r.final_url}` : ""}</span>
      </div>
    </section>
  );
}

/** Up to three short examples of raw-HTML text that is gone after rendering. */
function removedSamples(d: CheckResult["diff"]): string[] {
  return d.removed.slice(0, 3).map((x) => {
    const t = x.text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#>*_`|]+/g, " ").replace(/\s+/g, " ").trim();
    const c = t.replace(/[.,;:!?…]+$/, "");
    return c.length > 60 ? `${c.slice(0, 57)}…` : c;
  }).filter(Boolean);
}

const kbs = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export default function CheckPage({ health, openId }: { health: Health | null; openId: number | null }) {
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [res, setRes] = useState<CheckResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState("raw");
  const [saved, setSaved] = useState<string | null>(null); // set when the result on screen was reopened from history
  const [opening, setOpening] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const shownId = useRef<number | null>(null);
  const resRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!running) return;
    const start = performance.now();
    const id = setInterval(() => setT((performance.now() - start) / 1000), 250);
    return () => clearInterval(id);
  }, [running]);

  // Reopen a past check (#check/<id>) exactly as it was, without fetching the page again.
  useEffect(() => {
    if (openId == null) {
      if (shownId.current != null) { shownId.current = null; setRes(null); setSaved(null); setErr(null); }
      return;
    }
    if (shownId.current === openId) return;
    shownId.current = openId;
    abort.current?.abort();
    setRunning(null); setErr(null); setOpening(true);
    api.historyEntry(openId).then((e) => {
      if (shownId.current !== openId) return;
      setRes({ ...e.result, history_id: e.id });
      setUrl(e.url);
      setSaved(e.created_at);
      setTab(e.result.state === "blocked" ? "bots" : "raw");
    }).catch((e) => {
      if (shownId.current !== openId) return;
      setRes(null); setSaved(null);
      setErr((e as Error).message || "That past check couldn't be opened.");
    }).finally(() => setOpening(false));
  }, [openId]);

  // "Re-run" on the Past checks page lands here.
  useEffect(() => {
    const go = () => {
      const u = sessionStorage.getItem("aibv-rerun");
      if (!u) return;
      sessionStorage.removeItem("aibv-rerun");
      setUrl(u);
      void run(u);
    };
    go();
    window.addEventListener("aibv-rerun", go);
    return () => window.removeEventListener("aibv-rerun", go);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (target = url) => {
    const u = target.trim();
    if (!validUrl(u)) { setInvalid(true); return; }
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setInvalid(false); setErr(null); setRes(null); setSaved(null); setT(0); setRunning(u);
    try {
      const r = await api.check(u, ac.signal);
      if (abort.current !== ac) return;
      setRes(r);
      setTab(r.state === "blocked" ? "bots" : "raw");
      if (r.history_id != null) {
        // Keep the traffic light with the saved entry so the Past checks list can show it.
        const v = verdict(r);
        void api.patchHistory(r.history_id, { light: v.light, title: v.title }).catch(() => {});
        shownId.current = r.history_id;
        window.history.replaceState(null, "", `#check/${r.history_id}`);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setErr((e as Error).message || "The check failed");
    } finally {
      if (abort.current === ac) setRunning(null);
    }
  };

  const openTab = (k: string) => { setTab(k); resRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  return (
    <div className="page">
      <section className="card hero">
        <p className="eyebrow">AI bot view</p>
        <h1>See a page the way AI crawlers do</h1>
        <p className="lede">Most AI crawlers and RAG retrievers read the raw HTML and never run JavaScript. Enter one URL to compare what they get with what a browser shows, and check whether they are allowed in at all.</p>
        <form className="runrow" noValidate onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <input className={`in${invalid ? " err" : ""}`} value={url} placeholder="https://example.com/page" aria-label="Page URL"
            autoComplete="off" spellCheck={false} onChange={(e) => { setUrl(e.target.value); setInvalid(false); }} />
          <button className="btn" type="submit" disabled={!!running}><Play />{running ? "Running…" : "Run"}</button>
        </form>
        <div className="fielderr" style={{ display: invalid ? "block" : "none" }}>That isn't a full web address. Include https:// and a domain, for example https://example.com/page.</div>
        <div className="opts">
          <span>Fetch as <b>Desktop Chrome</b></span>
          <span>Wait for JS <b>DOM-ready + {health?.settle_s ?? 2.5} s, up to {health?.render_timeout_s ?? 30} s</b></span>
          <span>Cookie banners <b>auto-dismissed</b></span>
          <span>Images, fonts and trackers <b>skipped</b></span>
        </div>
      </section>

      {running && <Loading url={running} t={t} />}

      {err && !running && (
        <section className="card state"><div className="errbox">
          <div className="badge" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}><Warn /></div>
          <div><p className="eyebrow" style={{ color: "var(--bad)" }}>Error</p><h2>The check didn't run</h2><p>{err}</p>
            <p className="hint">Is the backend running? See the README for how to start it.</p>
            <div className="acts"><button className="ghost" onClick={() => void run()}>Try again</button></div></div>
        </div></section>
      )}

      {opening && !running && <section className="card state"><p className="hint" style={{ margin: 0 }}>Opening the saved check…</p></section>}

      {res && !running && (
        <>
          {saved && (
            <div className="notice saved"><History sm /><div>
              <b>Saved check from {fmtWhen(saved)}.</b> This is the result exactly as it was; nothing was fetched again.
              <div className="acts"><button className="ghost" onClick={() => void run(res.url)}>Re-run now</button><a className="ghost" href="#history">All past checks</a></div>
            </div></div>
          )}
          {res.history_error && <div className="notice w"><Warn style={{ color: "var(--warn)", flex: "none" }} /><div>{res.history_error}</div></div>}
          {res.state !== "ok" && <Problem r={res} onTab={openTab} onRetry={() => void run(res.url)} />}
          <VerdictCard r={res} />
          <BotReadsCard r={res} />
          <Summary r={res} />
          <section className="card" ref={resRef}>
            <Results r={res} tab={tab} setTab={setTab} />
          </section>
        </>
      )}

      <div className="foot">
        <span>Each run fetches the page fresh from this computer. Every check is saved on this computer: see <a href="#history">Past checks</a>.</span>
      </div>
    </div>
  );
}
