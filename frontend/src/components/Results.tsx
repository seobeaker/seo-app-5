import { Fragment, useMemo, useState } from "react";
import { addedLines, botSummary, copy, download, highlight, host, htmlLines, kb, splitBoilerplate, topSchema } from "../lib/lib";
import type { BotResult, CheckResult, HeadFacts } from "../types";
import ChunksPane from "./Chunks";
import { Info, Plus, Warn } from "./Icons";

const MAX_LINES = 3000;

function Code({ lines, added }: { lines: string[]; added?: boolean[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, MAX_LINES);
  const html = useMemo(
    () => shown.map((l, i) => `<span class="ln${added?.[i] ? " add" : ""}">${highlight(l)}</span>`).join(""),
    [shown, added],
  );
  return (
    <>
      <pre className="code" dangerouslySetInnerHTML={{ __html: html }} />
      {lines.length > MAX_LINES && !all && (
        <p className="hint">Showing the first {MAX_LINES.toLocaleString()} of {lines.length.toLocaleString()} lines.{" "}
          <button className="ghost" onClick={() => setAll(true)}>Show all</button></p>
      )}
    </>
  );
}

function Missing({ what, why }: { what: string; why: string | null }) {
  return <div className="notice w"><Warn style={{ color: "var(--warn)" }} /><div><b>{what} isn't available.</b> {why}</div></div>;
}

function RawPane({ r }: { r: CheckResult }) {
  const [fold, setFold] = useState(true);
  const { lines, folded } = useMemo(() => htmlLines(r.raw.html ?? "", fold), [r.raw.html, fold]);
  if (!r.raw.html) return <Missing what="Raw HTML" why={r.raw.error} />;
  return (
    <>
      <div className="ptool"><span>What GPTBot, ClaudeBot and PerplexityBot receive. No JavaScript was run.{r.raw.truncated && " Very large page: cut to the first 3 MB."}</span>
        <span className="r"><label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} style={{ accentColor: "var(--blue)" }} /> Fold scripts and styles{fold && folded ? ` (${folded})` : ""}</label>
          <button className="ghost" onClick={() => copy(r.raw.html!)}>Copy</button></span></div>
      <Code lines={lines} />
    </>
  );
}

function RenderedPane({ r }: { r: CheckResult }) {
  const [fold, setFold] = useState(true);
  const data = useMemo(() => {
    if (!r.rendered.html) return null;
    const ren = htmlLines(r.rendered.html, fold);
    const raw = htmlLines(r.raw.html ?? "", fold);
    return { ...ren, added: addedLines(raw.lines, ren.lines) };
  }, [r.rendered.html, r.raw.html, fold]);
  if (!data) return <Missing what="Rendered HTML" why={r.rendered.error ?? r.rendered.blocked} />;
  return (
    <>
      <div className="ptool"><span>The DOM after Chromium ran the page's JavaScript. Lines marked <b style={{ color: "var(--violet)" }}>+</b> are not in the raw HTML.</span>
        <span className="r"><label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} style={{ accentColor: "var(--blue)" }} /> Fold scripts and styles</label>
          <button className="ghost" onClick={() => copy(r.rendered.html!)}>Copy</button></span></div>
      <Code lines={data.lines} added={data.added} />
    </>
  );
}

function MarkdownPane({ r }: { r: CheckResult }) {
  const [hide, setHide] = useState(false);
  const [src, setSrc] = useState<"rendered" | "raw">(r.markdown.rendered ? "rendered" : "raw");
  const md = r.markdown[src];
  const segs = useMemo(() => (md ? splitBoilerplate(md.full, md.fit) : []), [md]);
  if (!md) return <Missing what={`Markdown from ${src === "raw" ? "raw" : "rendered"} HTML`} why={src === "rendered" ? r.rendered.error : r.raw.error} />;
  const total = segs.reduce((n, x) => n + x.words, 0);
  const boil = segs.filter((x) => x.kind === "boiler").reduce((n, x) => n + x.words, 0);
  const pct = total ? Math.round((100 * boil) / total) : 0;
  const text = hide ? md.fit : md.full;
  return (
    <>
      <div className="ptool">
        <div className="seg"><button className={src === "rendered" ? "on" : ""} disabled={!r.markdown.rendered} onClick={() => setSrc("rendered")}>From rendered</button><button className={src === "raw" ? "on" : ""} onClick={() => setSrc("raw")}>From raw</button></div>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} style={{ accentColor: "var(--blue)" }} /> Hide boilerplate</label>
        <span>{total.toLocaleString()} words · {boil.toLocaleString()} boilerplate ({pct}%)</span>
        <span className="r"><button className="ghost" onClick={() => copy(text)}>Copy</button>
          <button className="ghost" onClick={() => download(`${host(r.final_url)}-${src}-${hide ? "main" : "full"}.md`, text)}>Download .md</button></span>
      </div>
      <div className="legend" style={{ margin: "0 2px 10px" }}>
        <span style={{ ["--c" as string]: "var(--fg-2)" }}>Main content · {(total - boil).toLocaleString()} words</span>
        <span style={{ ["--c" as string]: "var(--warn)" }}>Boilerplate · {boil.toLocaleString()} words</span>
      </div>
      <div className="md">
        {segs.length === 0 && <div className="b boil">No text found.</div>}
        {hide
          ? md.fit.split(/\n\s*\n/).filter((b) => b.trim()).map((b, i) => (
            <div key={i}>{i > 0 && <div className="gap" />}{b.split("\n").filter((l) => l.trim()).map((l, j) => <div key={j} className={`b${/^#{1,6}\s/.test(l) ? " h" : ""}`}>{l}</div>)}</div>
          ))
          : segs.map((sg, i) => (
            <Fragment key={i}>{i > 0 && <div className="gap" />}<div className={sg.kind === "boiler" ? "bp" : undefined}>
              {sg.label && <div className="bp-l">{sg.label} · {sg.words.toLocaleString()} word{sg.words === 1 ? "" : "s"}</div>}
              {sg.lines.map((l, j) => l.trim()
                ? <div key={j} className={`b${/^#{1,6}\s/.test(l) ? " h" : ""}`}>{l}</div>
                : <div key={j} className="gap" />)}
            </div></Fragment>
          ))}
      </div>
      <p className="hint">
        {hide ? "Showing Crawl4AI's filtered Markdown (main content only), the part a RAG retriever is most likely to keep."
          : "The whole page converted to Markdown, as an AI crawler would store it. Highlighted blocks are boilerplate: the parts Crawl4AI's content filter drops. Labels are a best guess from where the block sits and how many links it has."}
      </p>
    </>
  );
}

function DiffPane({ r }: { r: CheckResult }) {
  const [side, setSide] = useState(false);
  const [only, setOnly] = useState(false);
  const d = r.diff;
  if (!d.available) return <Missing what="The diff" why={`It needs the rendered page. ${r.rendered.error ?? ""}`} />;
  const heads = r.facts.headings.filter((h) => !h.in_raw).length;
  const blocks = d.blocks.filter((b) => !only || b.lines.some((l) => l.added));
  const render = (bs: typeof blocks, mark: boolean, onlyAdded: boolean) => bs.map((b, i) => (
    <div key={i}>{i > 0 && <div className="gap" />}
      {b.lines.filter((l) => !onlyAdded || l.added).map((l, j) => (
        <div key={j} className={`b${/^#{1,6}\s/.test(l.text) ? " h" : ""}${mark && l.added ? " add" : ""}`}>{l.text}</div>
      ))}
    </div>
  ));
  return (
    <>
      <div className={`notice ${d.words_js_only ? "v" : ""}`}><Plus style={{ color: "var(--violet)" }} />
        <div>{d.words_js_only
          ? <><b>{d.words_js_only.toLocaleString()} words{heads ? ` and ${heads} heading${heads > 1 ? "s" : ""}` : ""} only exist after JavaScript.</b> Highlighted lines are in the rendered page but not in the raw HTML.</>
          : <><b>No text is added by JavaScript.</b> Everything in the rendered page is already in the raw HTML.</>}
          {(d.words_removed ?? 0) > 0 && ` ${d.words_removed!.toLocaleString()} word${d.words_removed === 1 ? " is" : "s are"} in the raw HTML but not in the rendered page, so JavaScript replaced or removed ${d.words_removed === 1 ? "it" : "them"} (lines listed at the bottom).`}</div></div>
      <div className="ptool">
        <div className="seg"><button className={!side ? "on" : ""} onClick={() => setSide(false)}>Inline</button><button className={side ? "on" : ""} onClick={() => setSide(true)}>Side by side</button></div>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} style={{ accentColor: "var(--violet)" }} /> Only show JS-added content</label>
        <span>Compared over the full-page Markdown of both versions.</span>
      </div>
      {!side ? <div className="md">{render(blocks, true, only)}</div> : (
        <div className="split">
          <div><p className="colh">Raw HTML <span className="tag">{(d.words_in_both ?? 0).toLocaleString()} words</span></p>
            <div className="md">{render(d.blocks.map((b) => ({ ...b, lines: b.lines.filter((l) => !l.added) })).filter((b) => b.lines.length), false, false)}</div></div>
          <div><p className="colh">After JavaScript <span className="tag js">{(d.words_rendered ?? 0).toLocaleString()} words</span></p>
            <div className="md">{render(blocks, true, only)}</div></div>
        </div>
      )}
      {d.removed.length > 0 && (
        <details className="json"><summary>In the raw HTML but not after rendering: {d.words_removed?.toLocaleString()} words on {d.removed.length} line{d.removed.length > 1 ? "s" : ""}</summary>
          <div className="md" style={{ border: 0, borderRadius: 0 }}>{d.removed.map((x, i) => (
            <div key={i} className="b boil">{x.text}<span className="tag" style={{ marginLeft: 8, fontFamily: "DM Sans" }}>{x.line_words && x.line_words !== x.words ? `${x.words} of ${x.line_words} words gone` : `${x.words} word${x.words > 1 ? "s" : ""} gone`}</span></div>
          ))}</div></details>
      )}
    </>
  );
}

function same(a?: string | null, b?: string | null, ren?: boolean) {
  if (!ren) return "raw HTML only (no render)";
  if ((a ?? null) === (b ?? null)) return "same in raw and rendered";
  if (!a && b) return "only after JS";
  if (a && !b) return "removed by JS";
  return "changed by JS";
}

function FactsPane({ r }: { r: CheckResult }) {
  const fr = r.facts.raw as HeadFacts;
  const fn = r.facts.rendered;
  if (!fr || !("title" in fr)) return <Missing what="Page facts" why={r.raw.error} />;
  const H = r.raw.headers ?? {};
  const keys = ["content-type", "x-robots-tag", "cache-control", "last-modified", "content-language", "server", "vary", "link"];
  const canonAbs = fr.canonical ? new URL(fr.canonical, r.final_url).href : null;
  const ogKeys = [...new Set([...Object.keys(fr.og ?? {}), ...Object.keys(fn?.og ?? {})])];
  const ogJs = fn ? ogKeys.filter((k) => !fr.og?.[k] && fn.og?.[k]) : [];
  const tagFor = (s: string) => <span className={`tag ${s === "only after JS" || s === "changed by JS" || s === "removed by JS" ? "js" : ""}`}>{s}</span>;
  const row = (label: string, a: string | null | undefined, b: string | null | undefined, extra?: string) => (
    <><div>{label}</div><div>{(b ?? a) || <span className="tag">Not set</span>}<small>{(b ?? a) ? `${(b ?? a)!.length} characters · ` : ""}{tagFor(same(a, b, !!fn))}{extra ? ` · ${extra}` : ""}</small></div></>
  );
  return (
    <div className="grid2">
      <div>
        <p className="sub">Response</p>
        <div className="chain">
          {r.raw.redirects.map((h, i) => (
            <div key={i}><span className="code3" style={{ color: h.status >= 400 ? "var(--bad)" : h.status >= 300 ? "var(--warn)" : "var(--good)" }}>{h.status}</span><span className="mono">{h.url}</span></div>
          ))}
          {r.raw.redirects.length === 0 && <div>{r.raw.error}</div>}
        </div>
        <p className="sub" style={{ marginTop: 20 }}>Key headers</p>
        <div className="kv">
          {keys.map((k) => <Fragment key={k}><div>{k}</div><div className="mono">{H[k] ?? <span className="tag" style={{ fontFamily: "DM Sans" }}>Not set</span>}</div></Fragment>)}
        </div>
        <p className="sub" style={{ marginTop: 20 }}>Head tags</p>
        <div className="kv">
          {row("Title", fr.title, fn?.title)}
          {row("Meta description", fr.description, fn?.description)}
          <div>Canonical</div><div className="mono">{fn?.canonical ?? fr.canonical ?? <span className="tag">Not set</span>}
            <small style={{ fontFamily: "DM Sans" }}>{canonAbs && (canonAbs === r.final_url ? <span className="tag good">Self-referencing</span> : <span className="tag warn">Points elsewhere</span>)}
              {" "}{tagFor(same(fr.canonical, fn?.canonical, !!fn))}{fr.canonical_count > 1 ? ` · ${fr.canonical_count} canonical tags` : ""}</small></div>
          <div>Meta robots</div><div className="mono">{fn?.robots ?? fr.robots ?? <span className="tag">Not set</span>}<small style={{ fontFamily: "DM Sans" }}>{tagFor(same(fr.robots, fn?.robots, !!fn))}</small></div>
          {Object.entries({ ...fr.bot_robots, ...(fn?.bot_robots ?? {}) }).map(([k, v]) => <Fragment key={k}><div>meta {k}</div><div className="mono">{v}</div></Fragment>)}
          <div>html lang</div><div className="mono">{fn?.lang ?? fr.lang ?? "Not set"}</div>
          <div>Open Graph</div><div>{ogKeys.length ? ogKeys.join(", ") : "None"} {ogJs.length > 0 && <span className="tag js">{ogJs.join(", ")} only after JS</span>}</div>
          <div>hreflang</div><div>{(fn ?? fr).hreflang_count ? `${(fn ?? fr).hreflang_count} alternates` : "None"}</div>
        </div>
      </div>
      <div>
        <p className="sub">Headings outline <span className="tag">{fn ? "Rendered" : "Raw"}</span></p>
        <div className="outline">
          {r.facts.headings.length === 0 && <div style={{ color: "var(--fg-3)" }}>No headings found</div>}
          {r.facts.headings.map((h, i) => (
            <div key={i} style={{ paddingLeft: 14 + (h.level - 1) * 20 }}><span className="lv">H{h.level}</span><span className="t">{h.text}</span>
              {fn && (h.in_raw ? <span className="tag good">raw</span> : <span className="tag js">only after JS</span>)}</div>
          ))}
        </div>
        <p className="hint">Headings tagged “only after JS” are invisible to crawlers that skip JavaScript.</p>
      </div>
    </div>
  );
}

function SchemaPane({ r }: { r: CheckResult }) {
  const s = r.schema;
  const top = topSchema(s.items);
  const js = top.filter((i) => i.found === "js_only");
  const formats = new Set(s.items.map((i) => i.format));
  return (
    <>
      {js.length > 0 && <div className="notice w"><Warn style={{ color: "var(--warn)" }} /><div><b>{[...new Set(js.map((i) => i.type))].join(", ")} {js.length > 1 ? "are" : "is"} added by JavaScript.</b> Google can see {js.length > 1 ? "them" : "it"} after rendering, but crawlers that read raw HTML will not.</div></div>}
      {!r.rendered.ok && <div className="notice"><Info style={{ color: "var(--fg-3)" }} /><div>The rendered page is missing, so only the raw HTML was checked.</div></div>}
      {s.errors.map((e) => <div key={e} className="notice w"><Warn style={{ color: "var(--warn)" }} /><div>{e}</div></div>)}
      <div className="tw"><table>
        <thead><tr><th>Type</th><th>Format</th><th>Found in</th><th>Properties</th><th>Source</th></tr></thead>
        <tbody>
          {s.items.map((i, k) => (
            <tr key={k}>
              <td style={i.depth ? { paddingLeft: 16 + i.depth * 18 } : undefined}><b style={i.depth ? { fontWeight: 500 } : undefined}>{i.type}</b>{i.parent && <small>on {i.parent}</small>}{i.count > 1 && <small>{i.count} times</small>}</td>
              <td>{i.format}</td>
              <td>{i.found === "both" ? <span className="tag good">Raw HTML</span> : i.found === "js_only" ? <span className="tag js">Only after JS</span> : <span className="tag warn">Removed by JS</span>}</td>
              <td>{i.properties.join(", ") || "–"}{i.js_properties && <small>+ {i.js_properties.join(", ")} after JS</small>}</td>
              <td className="mono">{i.source}</td>
            </tr>
          ))}
          {["JSON-LD", "Microdata", "RDFa"].filter((f) => !formats.has(f)).map((f) => (
            <tr key={f}><td style={{ color: "var(--fg-3)" }}>{f}</td><td style={{ color: "var(--fg-3)" }}>—</td><td colSpan={3} style={{ color: "var(--fg-3)" }}>None found</td></tr>
          ))}
        </tbody>
      </table></div>
      {s.raw_blocks.map((b) => (
        <details key={`r${b.n}`} className="json"><summary>JSON-LD #{b.n} in &lt;{b.where}&gt; (raw HTML){b.types?.length ? ` · ${b.types.join(", ")}` : ""}{!b.valid && " · invalid JSON"}</summary><Code lines={b.json.split("\n")} /></details>
      ))}
      {s.rendered_blocks.filter((b) => !s.raw_blocks.some((x) => x.json === b.json)).map((b) => (
        <details key={`n${b.n}`} className="json"><summary>JSON-LD #{b.n} in &lt;{b.where}&gt; (rendered DOM only){b.types?.length ? ` · ${b.types.join(", ")}` : ""}</summary><Code lines={b.json.split("\n")} /></details>
      ))}
    </>
  );
}

function Verdict({ b }: { b: BotResult }) {
  const cls = b.verdict === "allowed" ? "good" : b.verdict === "blocked" ? "bad" : "warn";
  return <span className={`tag ${cls}`}>{b.label}</span>;
}

function RuleCell({ b }: { b: BotResult }) {
  if (b.verdict === "unknown") return <td><small style={{ fontFamily: "DM Sans" }}>{b.reason}</small></td>;
  return (
    <td className="mono">
      {b.group?.length ? <>User-agent: {b.group.join(", ")}<br /></> : null}
      {b.rule ?? <span style={{ fontFamily: "DM Sans", color: "var(--fg-3)" }}>No matching rule</span>}
      {b.rule_line ? <span style={{ color: "var(--fg-3)" }}> (line {b.rule_line})</span> : null}
      <small style={{ fontFamily: "DM Sans" }}>{b.falls_back && b.group?.length ? `No ${b.token} group, falls back to *` : b.reason}</small>
    </td>
  );
}

function BotsPane({ r }: { r: CheckResult }) {
  const rb = r.robots;
  const idx = r.facts.index;
  const f = (r.facts.rendered ?? r.facts.raw) as HeadFacts | undefined;
  const sum = botSummary(r);
  const ruleLines = new Set(rb.bots.map((b) => b.rule_line).filter(Boolean));
  const robotsHtml = (rb.text ?? "").split("\n").map((l, i) => `<span class="ln${ruleLines.has(i + 1) ? " hit" : ""}">${highlight(l)}</span>`).join("");
  return (
    <>
      {sum.unknown && (
        <div className="notice w"><Warn style={{ color: "var(--warn)" }} /><div><b>robots.txt could not be read, so access is Unknown for every bot.</b> {rb.reason}. Bots that can't read robots.txt may stay away or may crawl anyway, depending on the bot.</div></div>
      )}
      <div className="tw"><table>
        <thead><tr><th>Bot</th><th>Operated by</th><th>What it's used for</th><th>Deciding robots.txt rule</th><th>This URL</th></tr></thead>
        <tbody>
          {rb.bots.map((b) => (
            <tr key={b.name} className="botrow"><td className="who">{b.name}</td><td>{b.operator}</td><td>{b.purpose}{b.note && <small>{b.note}</small>}</td><RuleCell b={b} /><td><Verdict b={b} /></td></tr>
          ))}
        </tbody>
      </table></div>
      <p className="hint">Checked path <span className="mono">{rb.path}</span>. The bot list comes from <span className="mono">backend/app/bots.json</span>; more bots can be switched on there.</p>
      <div className="grid2" style={{ marginTop: 20 }}>
        <div>
          <p className="sub">Page-level signals</p>
          <div className="kv">
            <div>meta robots</div><div>{f?.robots ?? "Not set"} {idx && <span className={`tag ${idx.noindex ? "bad" : "good"}`}>{idx.noindex ? "noindex" : "OK"}</span>}</div>
            <div>X-Robots-Tag</div><div>{r.facts.x_robots_tag ?? "Not set"}</div>
            <div>nosnippet</div><div>{idx?.nosnippet ? <span className="tag bad">Set</span> : "Not set"}<small>Stops Google quoting the page in snippets and AI Overviews</small></div>
            <div>data-nosnippet</div><div>{f?.nosnippet_elements ? `${f.nosnippet_elements} element${f.nosnippet_elements > 1 ? "s" : ""}` : "None"}
              {r.facts.rendered && (r.facts.raw as HeadFacts).nosnippet_elements !== r.facts.rendered.nosnippet_elements && <span className="tag js"> differs after JS</span>}</div>
            <div>noai / noimageai</div><div>{idx?.noai || idx?.noimageai ? [idx.noai && "noai", idx.noimageai && "noimageai"].filter(Boolean).join(", ") : "Not set"}<small>Non-standard; few bots read it</small></div>
            <div>Googlebot rule</div><div>{rb.googlebot ? `${rb.googlebot.label}${rb.googlebot.group?.length ? ` (User-agent: ${rb.googlebot.group.join(", ")})` : ""}` : "Unknown"}</div>
          </div>
          {rb.sitemaps.length > 0 && (
            <><p className="sub" style={{ marginTop: 20 }}>Sitemaps in robots.txt</p>
              <div className="chain">{rb.sitemaps.map((s) => <div key={s}><span className="mono">{s}</span></div>)}</div></>
          )}
        </div>
        <div>
          <p className="sub">robots.txt <span className="tag">{host(rb.final_url ?? rb.url)} · {rb.status ?? "no answer"}{rb.readable && !rb.no_file ? ` · ${rb.line_count} lines` : ""}</span>
            {rb.redirects.length > 0 && <span className="tag warn">{rb.redirects.length} redirect{rb.redirects.length > 1 ? "s" : ""}</span>}</p>
          {rb.text ? <pre className="code" dangerouslySetInnerHTML={{ __html: robotsHtml }} />
            : <div className="notice">{rb.reason ?? "Empty file"}</div>}
          {rb.text && ruleLines.size > 0 && <p className="hint">Highlighted lines decided a bot's result.</p>}
        </div>
      </div>
    </>
  );
}

export default function Results({ r, tab, setTab }: { r: CheckResult; tab: string; setTab: (t: string) => void }) {
  const sum = botSummary(r);
  const top = topSchema(r.schema.items);
  const tabs: { k: string; label: string; n?: string }[] = [
    { k: "raw", label: "Raw HTML", n: r.raw.html ? kb(r.raw.bytes) : undefined },
    { k: "ren", label: "Rendered HTML", n: r.rendered.bytes ? kb(r.rendered.bytes) : undefined },
    { k: "md", label: "Markdown" },
    { k: "diff", label: "Diff", n: r.diff.words_js_only != null ? `+${r.diff.words_js_only.toLocaleString()} words` : undefined },
    { k: "facts", label: "Page facts" },
    { k: "schema", label: "Schema", n: String(top.length) },
    { k: "bots", label: "AI-bot access", n: sum.unknown ? "?" : `${sum.allowed}/${sum.total}` },
    { k: "chunks", label: "Chunks", n: r.chunks?.methods.structure.summary ? String(r.chunks.methods.structure.summary.count) : undefined },
  ];
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} className={tab === t.k ? "on" : ""} onClick={() => setTab(t.k)}>
            {t.label}{t.k === "bots" && sum.unknown && <Warn style={{ width: 15, height: 15, color: "var(--warn)" }} />}{t.n && <span className="n">{t.n}</span>}
          </button>
        ))}
      </div>
      <div className="pane on">
        {tab === "raw" && <RawPane r={r} />}
        {tab === "ren" && <RenderedPane r={r} />}
        {tab === "md" && <MarkdownPane r={r} />}
        {tab === "diff" && <DiffPane r={r} />}
        {tab === "facts" && <FactsPane r={r} />}
        {tab === "schema" && <SchemaPane r={r} />}
        {tab === "bots" && <BotsPane r={r} />}
        {tab === "chunks" && <ChunksPane r={r} />}
      </div>
    </>
  );
}
