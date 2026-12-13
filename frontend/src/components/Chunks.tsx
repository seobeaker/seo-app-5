import { useMemo, useState } from "react";
import { chunkLines, copy, download, host, WARN_LABELS } from "../lib/lib";
import type { CheckResult, Chunk, ChunkMethod } from "../types";
import { Info, Warn } from "./Icons";

type M = "structure" | "tokens" | "semantic";
const ORDER: M[] = ["structure", "tokens", "semantic"];
const NAMES: Record<M, string> = { structure: "By headings", tokens: "By tokens", semantic: "By meaning" };
const SHORT: Record<M, string> = { structure: "headings", tokens: "tokens", semantic: "meaning" };
const SHOW = 40;

function howItWorks(m: M, x: ChunkMethod): string {
  const s = x.settings;
  if (m === "structure")
    return `Starts a new chunk at every H1 to H3 heading. Sections over ${s.max_words} words are split at paragraph breaks, and pieces under ${s.min_words} words join a neighbour. Tables and lists stay whole where possible.`;
  if (m === "tokens")
    return `Cuts every ${s.size} tokens, with ${s.overlap} tokens (about 10%) repeated at the start of the next chunk. It ignores headings and sentences, so cuts land mid-sentence. Tokens counted with ${s.tokenizer ?? "tiktoken"}.`;
  return `Runs all-MiniLM-L6-v2 on this server (no API key) to compare each sentence with the next, and cuts where the meaning shifts most (the sharpest ${100 - Number(s.percentile ?? 90)}% of drops). Chunks stay between ${s.min_words} and ${s.max_words} words.${s.truncated ? " Only the first 1,500 sentences were used." : ""}`;
}

function ChunkCard({ c, method }: { c: Chunk; method: M }) {
  const lines = useMemo(() => chunkLines(c.text, c.overlap_chars ?? 0), [c]);
  const path = c.path.length ? c.path.join(" › ") : "Before the first heading";
  return (
    <div className={`chunk${c.warnings.length ? " has-w" : ""}`}>
      <div className="ch-head">
        <span className="ch-n">#{c.n}</span>
        <span className="ch-path" title={path}>
          {c.path_is_nearest && c.path.length > 0 && <span className="ch-near">Under </span>}{path}
          {c.also.length > 0 && <span className="ch-also"> + {c.also.join(", ")}</span>}
        </span>
        <span className="ch-count">{c.words.toLocaleString()} words · {c.tokens != null ? `${c.tokens.toLocaleString()} tokens` : "tokens n/a"}</span>
      </div>
      <div className="ch-body">
        {lines.map((l, i) => l.blank ? <div key={i} className="gap" /> : (
          <div key={i} className={`rt${l.heading ? ` h${l.heading}` : ""}`}>
            {l.ov && <span className="ov" title="Repeated from the previous chunk (overlap)">{l.ov}</span>}{l.text}
          </div>
        ))}
      </div>
      {method === "tokens" && (c.overlap_chars ?? 0) > 0 && <div className="ch-ovkey">Shaded text is repeated from the previous chunk.</div>}
      {c.warnings.length > 0 && (
        <ul className="ch-warn">
          {c.warnings.map((w, i) => <li key={i}><Warn style={{ width: 15, height: 15, color: "var(--warn)", flex: "none" }} /><span><b>{WARN_LABELS[w.kind] ?? w.kind}.</b> {w.text}</span></li>)}
        </ul>
      )}
    </div>
  );
}

export default function ChunksPane({ r }: { r: CheckResult }) {
  const ch = r.chunks;
  const [m, setM] = useState<M>("structure");
  const [only, setOnly] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!ch) {
    return (
      <div className="notice w"><Warn style={{ color: "var(--warn)" }} /><div><b>Chunks aren't available.</b> They are made from the Markdown of the raw HTML,
        and there wasn't any. {r.steps.chunks?.error ?? r.raw.error ?? ""}</div></div>
    );
  }
  const x = ch.methods[m];
  const list = (x.chunks ?? []).filter((c) => !only || c.warnings.some((w) => w.kind === only));
  const shown = all ? list : list.slice(0, SHOW);
  const ran = ORDER.filter((k) => ch.methods[k].ok);
  const asText = x.chunks.map((c) => `--- Chunk ${c.n} · ${c.path.join(" > ") || "(no heading)"} · ${c.words} words · ${c.tokens ?? "?"} tokens\n\n${c.text}`).join("\n\n");

  return (
    <>
      <div className="notice"><Info style={{ color: "var(--blue)", flex: "none" }} /><div>
        <b>Example chunking. Real AI systems chunk differently.</b> Before an AI tool can quote a page, it cuts what it fetched into pieces
        ("chunks") and later retrieves only the best-matching pieces. This splits what the bot gets (the raw HTML as Markdown, the same text as
        "What the bot reads") three common ways, so you can see where answers and facts get cut off from their context.
      </div></div>

      <div className="card xcheck">
        <h3>Split in more than one way</h3>
        {ran.length < 2 ? (
          <p className="hint" style={{ margin: 0 }}>Needs at least two of the views to compare.</p>
        ) : ch.split_everywhere_total === 0 ? (
          <p className="ok-line">None of the {ch.key_items.toLocaleString()} key facts and question answers on this page is split by more than one method. Good.</p>
        ) : (
          <>
            <p className="lede-s">{ch.split_everywhere_total.toLocaleString()} of {ch.key_items.toLocaleString()} key facts and question answers end up cut in two by at least 2 of the {ran.length} methods.
              These are the most likely to be quoted wrong or missed, whatever the AI system uses. Keep each one in a single short paragraph, right under its heading.</p>
            <ul className="xlist">
              {ch.split_everywhere.map((it, i) => (
                <li key={i}>
                  <span className={`tag ${it.split_in.length === it.of ? "bad" : "warn"}`}>{it.split_in.length} of {it.of}</span>
                  <span>{it.kind === "answer"
                    ? <>Question <b>“{it.text}”</b> is cut from its answer{it.answer ? <> (“{it.answer.length > 90 ? it.answer.slice(0, 89) + "…" : it.answer}”)</> : null}</>
                    : <>Fact <b>“{it.text.length > 140 ? it.text.slice(0, 139) + "…" : it.text}”</b> is cut in two</>}
                    <span className="xby"> · by {it.split_in.map((k) => SHORT[k as M] ?? k).join(", ")}</span></span>
                </li>
              ))}
            </ul>
            {ch.split_everywhere_total > ch.split_everywhere.length && <p className="hint">Showing the first {ch.split_everywhere.length}.</p>}
          </>
        )}
      </div>

      <div className="ptool">
        <div className="seg">
          {ORDER.map((k) => (
            <button key={k} className={m === k ? "on" : ""} onClick={() => { setM(k); setOnly(null); setAll(false); }}>
              {NAMES[k]}{ch.methods[k].ok ? ` · ${ch.methods[k].summary?.count ?? 0}` : " · off"}
            </button>
          ))}
        </div>
        {x.ok && x.summary && <span>{x.summary.count.toLocaleString()} chunks · about {x.summary.avg_words.toLocaleString()} words{x.summary.avg_tokens != null ? ` / ${x.summary.avg_tokens.toLocaleString()} tokens` : ""} each · {x.summary.chunks_with_warnings} with warnings</span>}
        {x.ok && <span className="r"><button className="ghost" onClick={() => copy(asText)}>Copy</button>
          <button className="ghost" onClick={() => download(`${host(r.final_url)}-chunks-${m}.txt`, asText)}>Download</button></span>}
      </div>

      {!x.ok ? (
        <div className="notice w"><Warn style={{ color: "var(--warn)", flex: "none" }} /><div><b>{NAMES[m]} isn't available.</b> {x.error} The other views still work.</div></div>
      ) : (
        <>
          <p className="hint" style={{ margin: "0 2px 12px" }}>{howItWorks(m, x)}</p>
          {x.summary && Object.keys(x.summary.warnings).length > 0 && (
            <div className="wchips">
              <button className={`chip${!only ? " on" : ""}`} onClick={() => setOnly(null)}>All chunks <b>{x.summary.count}</b></button>
              {Object.entries(x.summary.warnings).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                <button key={k} className={`chip${only === k ? " on" : ""}`} onClick={() => { setOnly(only === k ? null : k); setAll(false); }}>
                  {WARN_LABELS[k] ?? k} <b>{n}</b>
                </button>
              ))}
            </div>
          )}
          <div className="chunks">
            {shown.map((c) => <ChunkCard key={`${m}-${c.n}`} c={c} method={m} />)}
          </div>
          {list.length > shown.length && <p className="hint">Showing {shown.length} of {list.length} chunks. <button className="ghost" onClick={() => setAll(true)}>Show all</button></p>}
          {ch.truncated && <p className="hint">This page is very long; only the first 400,000 characters were chunked.</p>}
        </>
      )}
    </>
  );
}
