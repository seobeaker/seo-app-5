import { useEffect, useState } from "react";
import { api } from "../api";
import type { HistoryList, HistoryRow } from "../types";
import { Bot, Star } from "./Icons";

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const fmtSize = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`);

export function ago(iso: string, now = Date.now()): string {
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 31) return `${days} days ago`;
  const months = Math.floor(days / 30.4);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

const LIGHT_LABEL = { good: "Good", check: "Check", problem: "Problem" } as const;
const STATE_LABEL: Record<string, string> = { partial: "Partial", timeout: "Timed out", blocked: "Blocked", error: "Error" };

function Light({ r }: { r: HistoryRow }) {
  if (!r.light) return <span className="hint" style={{ margin: 0 }}>Not rated</span>;
  return (
    <div className="hv">
      <span className={`hdot ${r.light}`} aria-hidden="true" />
      <div><b>{LIGHT_LABEL[r.light]}</b>{r.title && <small>{r.title}</small>}</div>
    </div>
  );
}

export default function HistoryPage({ onRerun }: { onRerun: (url: string) => void }) {
  const [data, setData] = useState<HistoryList | null>(null);
  const [q, setQ] = useState("");
  const [light, setLight] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pinned, setPinned] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; text: string } | null>(null);
  const [error, setError] = useState("");

  const load = () => {
    const p: Record<string, string> = {};
    if (q.trim()) p.q = q.trim();
    if (light) p.light = light;
    if (from) p.date_from = from;
    if (to) p.date_to = to;
    if (pinned) p.pinned = "true";
    api.history(p).then((d) => { setData(d); setError(""); }).catch((e) => setError((e as Error).message));
  };
  useEffect(() => { const t = window.setTimeout(load, 200); return () => window.clearTimeout(t); }, [q, light, from, to, pinned]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (id: number, body: { label?: string; pinned?: boolean }) => {
    try { await api.patchHistory(id, body); load(); } catch (e) { setError((e as Error).message); }
  };
  const remove = async (id: number) => {
    try { await api.deleteHistory(id); setConfirm(null); load(); } catch (e) { setError((e as Error).message); }
  };
  const saveLabel = () => { if (renaming) { void patch(renaming.id, { label: renaming.text }); setRenaming(null); } };

  const rows = data?.checks ?? [];
  const filtered = !!(q || light || from || to || pinned);

  return (
    <div className="page">
      <section className="card hero">
        <p className="eyebrow">Past checks</p>
        <h1>Every check is saved</h1>
        <p className="lede">Open any check exactly as it was, without fetching the page again. Re-run checks the page fresh
          and keeps the old result as its own entry. Everything stays on this computer.</p>
        <div className="hfilters">
          <label className="f-q"><span>Search</span>
            <input className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="URL or label" /></label>
          <label><span>Verdict</span>
            <select className="in" value={light} onChange={(e) => setLight(e.target.value)}>
              <option value="">All verdicts</option><option value="good">Good</option><option value="check">Check</option><option value="problem">Problem</option>
            </select></label>
          <label><span>From</span><input className="in" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label><span>To</span><input className="in" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="hpin"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pinned only</label>
      </section>

      {error && <div className="notice w" style={{ margin: 0 }}><div><b>Error:</b> {error}</div></div>}

      <section className="card hlist">
        <div className="hl-head">
          <span><b>{rows.length.toLocaleString()}</b> {rows.length === 1 ? "check" : "checks"}</span>
          <span className="r">Pinned first, then newest</span>
        </div>
        <div className="tw" style={{ border: 0, borderRadius: 0 }}>
          <table className="ht">
            <thead><tr>
              <th aria-label="Pinned" style={{ width: 36 }} /><th>Page</th><th>Verdict</th>
              <th className="num">Only after JS</th><th className="num">AI bots blocked</th><th>Checked</th><th />
            </tr></thead>
            <tbody>
              {data && rows.length === 0 && (
                <tr><td colSpan={7} className="hempty">
                  <Bot />{filtered ? "No past checks match." : "No checks yet. Every check you run will be saved here."}
                  <a href="#check">Check a page</a>
                </td></tr>
              )}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><button className={`pin${r.pinned ? " on" : ""}`} onClick={() => void patch(r.id, { pinned: !r.pinned })}
                    aria-label={`${r.pinned ? "Unpin" : "Pin"} ${r.url}`} title={r.pinned ? "Unpin" : "Pin to the top"}><Star on={r.pinned} /></button></td>
                  <td className="hurl">
                    {renaming?.id === r.id ? (
                      <form className="hrename" onSubmit={(e) => { e.preventDefault(); saveLabel(); }}>
                        <input className="in" autoFocus value={renaming.text} maxLength={120} placeholder="Label, e.g. client name"
                          onChange={(e) => setRenaming({ id: r.id, text: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} />
                        <button className="link">Save</button>
                      </form>
                    ) : (
                      <>
                        <a href={`#check/${r.id}`} title={r.url}>{r.url.replace(/^https?:\/\//, "")}</a>
                        {r.label && <small>{r.label}</small>}
                        {r.state && r.state !== "ok" && <span className={`tag ${r.state === "partial" ? "warn" : "bad"}`}>{STATE_LABEL[r.state] ?? r.state}</span>}
                      </>
                    )}
                  </td>
                  <td><Light r={r} /></td>
                  <td className="num">{r.pct_js_only != null ? `${Math.round(r.pct_js_only)}%` : "–"}</td>
                  <td className="num">{r.bots_total ? `${r.bots_blocked ?? 0} of ${r.bots_total}` : "–"}</td>
                  <td title={r.created_at}>{fmtDate(r.created_at)}<small>{ago(r.created_at)} · {fmtTime(r.created_at)}</small></td>
                  <td className="acts">
                    <a className="link" href={`#check/${r.id}`}>Open</a>
                    <button className="link" onClick={() => onRerun(r.url)} title="Check the page again now; this result is kept">Re-run</button>
                    <button className="link muted" onClick={() => setRenaming({ id: r.id, text: r.label })}>Rename</button>
                    {confirm === r.id
                      ? <><button className="link danger" onClick={() => void remove(r.id)}>Delete for good</button><button className="link" onClick={() => setConfirm(null)}>Keep</button></>
                      : <button className="link danger" onClick={() => setConfirm(r.id)} aria-label={`Delete ${r.url}`}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && (
          <div className="hl-foot">
            Past checks use {fmtSize(data.stored_bytes)} (compressed) in <code>data/app.db</code> in the app folder. Delete a check to free its space.
          </div>
        )}
      </section>
    </div>
  );
}
