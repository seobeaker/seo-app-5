import type { BotResult, CheckResult, SchemaItem } from "../types";

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m]!);

/** Light HTML syntax colouring for one already-escaped-free line. Returns HTML. */
export const highlight = (s: string) =>
  esc(s).replace(
    /(&lt;!--.*?--&gt;)|(&quot;.*?&quot;)|(&lt;\/?)([a-zA-Z][\w-]*)|( )([a-zA-Z_:][\w:.-]*)(?==)/g,
    (_m, c, q, lt, tg, sp, at) =>
      c ? `<span class="t-com">${c}</span>` : q ? `<span class="t-str">${q}</span>`
        : lt ? `${lt}<span class="t-tag">${tg}</span>` : `${sp}<span class="t-attr">${at}</span>`,
  );

export function validUrl(v: string): boolean {
  try {
    const u = new URL(v.trim());
    return /^https?:$/.test(u.protocol) && (u.hostname.includes(".") || u.hostname === "localhost");
  } catch {
    return false;
  }
}

export const kb = (n: number | null | undefined) =>
  n == null ? "–" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export const num = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString());
export const secs = (n: number | null | undefined) => (n == null ? "–" : `${n.toFixed(1)} s`);

/**
 * Splits HTML into display lines. Minified HTML is broken before each tag that opens a block so the
 * viewer stays readable. With fold=true, the bodies of <script> and <style> are replaced by a note.
 */
export function htmlLines(html: string, fold: boolean): { lines: string[]; folded: number } {
  let folded = 0;
  let h = html;
  if (fold) {
    h = h.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi, (m, open, tag, body, close) => {
      if (!body.trim() || /ld\+json/i.test(open)) return m;
      folded++;
      return `${open}…${Math.max(1, Math.round(body.length / 1024))} KB ${tag.toLowerCase()} folded…${close}`;
    });
  }
  const lines = h.split(/\r?\n/);
  const out: string[] = [];
  for (const l of lines) {
    if (l.length <= 400) { out.push(l); continue; }
    // Break long (minified) lines before block-level tags.
    const parts = l.split(/(?=<(?:\/?(?:head|body|header|footer|main|section|article|nav|div|p|ul|ol|li|h[1-6]|table|tr|script|style|link|meta|title|noscript|form|aside)\b))/i);
    out.push(...parts);
  }
  return { lines: out.filter((l) => l.trim() !== ""), folded };
}

/** Lines of `ren` whose trimmed text does not appear in `raw`. */
export function addedLines(rawLines: string[], renLines: string[]): boolean[] {
  const pool = new Set(rawLines.map((l) => l.trim()));
  return renLines.map((l) => !pool.has(l.trim()));
}

export interface Tile { k: string; v: string; tag?: { text: string; cls: string }; s: string }

export function botSummary(r: CheckResult): { allowed: number; total: number; unknown: boolean; blocked: BotResult[] } {
  const bots = r.robots.bots;
  return {
    allowed: bots.filter((b) => b.verdict === "allowed").length,
    total: bots.length,
    unknown: bots.some((b) => b.verdict === "unknown"),
    blocked: bots.filter((b) => b.verdict === "blocked"),
  };
}

export const topSchema = (items: SchemaItem[]) => items.filter((i) => i.depth === 0);

export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function host(u: string): string {
  try { return new URL(u).host; } catch { return u; }
}

export function pathOf(u: string): string {
  try { const x = new URL(u); return x.host.replace(/^www\./, "") + (x.pathname === "/" ? "" : x.pathname); } catch { return u; }
}

export function copy(text: string) {
  void navigator.clipboard?.writeText(text);
}

export function download(name: string, text: string, type = "text/markdown") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- Markdown boilerplate

export interface MdSegment {
  kind: "main" | "boiler";
  /** Best-guess label for a boilerplate segment (from its position and link density). */
  label?: string;
  lines: string[];
  words: number;
}

/** Lower-case words of a Markdown line, with link targets and URLs dropped. */
export function mdWords(s: string): string[] {
  // Links become their text with spaces around it, so "[Learn](/l)[About](/a)" is two words.
  const t = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, " $1 ").replace(/https?:\/\/\S+/g, " ").toLowerCase();
  return t.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
}

const COOKIE = /\b(cookie|cookies|consent|gdpr|privacy preferences)\b/i;

function labelFor(lines: string[], before: boolean, after: boolean): string {
  const text = lines.join("\n");
  if (COOKIE.test(text)) return "Cookie notice";
  const linkChars = (text.match(/\[[^\]]*\]\([^)]*\)/g) ?? []).reduce((n, l) => n + l.replace(/\]\([^)]*\)$/, "").length, 0);
  const visible = text.replace(/\]\([^)]*\)/g, "]").length || 1;
  const linky = linkChars / visible > 0.5;
  if (before) return linky ? "Header and navigation" : "Header";
  if (after) return linky ? "Footer links" : "Footer";
  return linky ? "Links (menu, related or sidebar)" : "Boilerplate";
}

/**
 * Splits the full-page Markdown into main-content and boilerplate segments, using Crawl4AI's filtered
 * ("fit") Markdown as the reference: a line whose words appear, in order, in the fit Markdown is main
 * content; any other line with words is boilerplate. Lines with no words (rules, code fences, empty
 * links) follow the line before them. Labels are a best guess from position and link density.
 */
/** For each line of `full`: is it main content (true) or boilerplate (false)? See splitBoilerplate. */
export function mainLines(full: string, fit: string): { line: string; w: number; main: boolean }[] {
  const fitText = ` ${mdWords(fit).join(" ")} `;
  const rows = full.split("\n").map((line) => {
    const w = mdWords(line);
    return { line, w: w.length, main: w.length ? fitText.includes(` ${w.join(" ")} `) : null as boolean | null };
  });
  // Lines with no words take the kind of the previous line (or the next, at the start).
  let prev: boolean | null = null;
  for (const r of rows) { if (r.main === null) r.main = prev; else prev = r.main; }
  let next: boolean | null = null;
  for (let i = rows.length - 1; i >= 0; i--) { if (rows[i].main === null) rows[i].main = next ?? true; else next = rows[i].main; }
  return rows as { line: string; w: number; main: boolean }[];
}

export function splitBoilerplate(full: string, fit: string): MdSegment[] {
  const rows = mainLines(full, fit);

  // Main content stays one run; boilerplate is split at blank lines so each block gets its own label.
  const segs: MdSegment[] = [];
  let gap = false;
  for (const r of rows) {
    if (!r.line.trim()) { gap = true; segs[segs.length - 1]?.lines.push(r.line); continue; }
    const kind = r.main ? "main" : "boiler";
    const last = segs[segs.length - 1];
    if (last && last.kind === kind && !(kind === "boiler" && gap)) { last.lines.push(r.line); last.words += r.w; }
    else segs.push({ kind, lines: [r.line], words: r.w });
    gap = false;
  }
  // Trim blank lines at segment edges into the gap between segments.
  for (const s of segs) {
    while (s.lines.length && !s.lines[0].trim()) s.lines.shift();
    while (s.lines.length && !s.lines[s.lines.length - 1].trim()) s.lines.pop();
  }
  const kept = segs.filter((s) => s.lines.length);
  const firstMain = kept.findIndex((s) => s.kind === "main");
  const lastMain = kept.length - 1 - [...kept].reverse().findIndex((s) => s.kind === "main");
  kept.forEach((s, i) => {
    if (s.kind === "boiler") s.label = labelFor(s.lines, firstMain === -1 || i < firstMain, firstMain !== -1 && i > lastMain);
  });
  return kept;
}

// ---------------------------------------------------------------- verdict and "what the bot reads"

export type Light = "good" | "check" | "problem";

/** Thresholds for the share of a page's words that only appear after JavaScript. */
export const JS_CHECK = 5;    // 5% or more: check
export const JS_PROBLEM = 20; // 20% or more: problem

export interface Verdict { light: Light; title: string; detail: string; why: string; notes: string[] }

export function verdict(r: CheckResult): Verdict {
  const d = r.diff;
  const notes: string[] = [];
  const blocked = r.robots.bots.filter((b) => b.verdict === "blocked").map((b) => b.name);
  const unknown = r.robots.bots.some((b) => b.verdict === "unknown");
  if (r.raw.blocked) notes.push(`The site refused our plain request (${r.raw.blocked}). AI bots will very likely be refused too.`);
  if (r.facts.index?.noindex) notes.push("The page is set to noindex, so search engines are told not to index it.");
  if (blocked.length) notes.push(`robots.txt blocks ${listNames(blocked)}, so ${blocked.length > 1 ? "those bots" : "that bot"} won't read the page at all.`);
  if (unknown) notes.push("robots.txt couldn't be read, so it's unknown whether AI bots are allowed in.");
  const jsSchema = topSchema(r.schema.items).filter((i) => i.found === "js_only").map((i) => i.type);
  if (jsSchema.length) notes.push(`Structured data (${listNames([...new Set(jsSchema)])}) only appears after JavaScript.`);

  const why = "ChatGPT, Claude and Perplexity crawlers read the page without running JavaScript, so text that needs JavaScript can't be used or quoted in their answers.";
  if (d.pct_js_only == null) {
    return { light: r.raw.blocked ? "problem" : "check", why,
      title: r.raw.blocked ? "AI bots are probably blocked from this page" : `AI bots get ${d.words_raw.toLocaleString()} words from this page`,
      detail: "The browser version couldn't be loaded, so we can't say how much text needs JavaScript.", notes };
  }
  const pct = d.pct_js_only;
  const readable = Math.round(100 - pct);
  const js = d.words_js_only ?? 0;
  let light: Light = pct >= JS_PROBLEM ? "problem" : pct >= JS_CHECK ? "check" : "good";
  if (r.raw.blocked || r.facts.index?.noindex) light = "problem";
  else if (light === "good" && (blocked.length || unknown || jsSchema.length)) light = "check";
  const title = js === 0 ? "AI bots can read all of this page's text" : `AI bots can read ${readable}% of this page`;
  const detail = js === 0
    ? "Everything a person sees is already in the page's HTML."
    : `${Math.round(pct)}% (${js.toLocaleString()} word${js === 1 ? "" : "s"}) only shows up after JavaScript runs, so bots miss it.`;
  return { light, title, detail, why: js === 0 && !notes.length ? "AI crawlers that skip JavaScript still get the full text." : why, notes };
}

export type BotLine = { text: string; kind: "main" | "menu"; swapped: boolean; heading: number; blank: boolean };

/**
 * The raw-HTML Markdown (exactly what a bot that skips JavaScript gets), one entry per line, tagged as
 * main content or menus/footers. `swapped` marks lines that JavaScript replaces or removes, so people
 * never see them but bots do.
 */
export function botReadLines(r: CheckResult): BotLine[] {
  const md = r.markdown.raw;
  if (!md) return [];
  const rows = mainLines(md.full, md.fit);
  // diff.removed lines are raw Markdown lines (cut to 1,000 characters); match them by text.
  const gone = new Map<string, number>();
  for (const x of r.diff.removed ?? []) gone.set(x.text, (gone.get(x.text) ?? 0) + 1);
  return rows.map(({ line, main }) => {
    const key = line.slice(0, 1000);
    const n = gone.get(key) ?? 0;
    if (n > 0) gone.set(key, n - 1);
    const h = /^(#{1,6})\s/.exec(line);
    const text = readable(line);
    return { text, kind: main ? "main" : "menu", swapped: n > 0, heading: h ? h[1].length : 0, blank: !text.trim() };
  });
}

export interface MissedBlock { lines: { text: string; heading: number }[]; words: number }

/** Text that only appears after JavaScript runs, grouped into the blocks it sits in, as reading text. */
export function botMisses(r: CheckResult): MissedBlock[] {
  if (!r.diff.available) return [];
  const out: MissedBlock[] = [];
  for (const b of r.diff.blocks) {
    let cur: MissedBlock | null = null;
    for (const l of b.lines) {
      const text = readable(l.text);
      if (l.added && text.trim()) {
        if (!cur) { cur = { lines: [], words: 0 }; out.push(cur); }
        const h = /^(#{1,6})\s/.exec(l.text);
        cur.lines.push({ text, heading: h ? h[1].length : 0 });
        cur.words += l.new_words ?? l.words;
      } else if (l.words) {
        cur = null;
      }
    }
  }
  return out;
}

/** Markdown line as plain reading text: link targets, image links, heading marks and emphasis removed. */
export function readable(line: string): string {
  if (/^\s*(```|~~~)/.test(line)) return ""; // code fence markers
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1 ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1 ")
    .replace(/ {2,}/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .replace(/^#{1,6}\s+/, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/^\s*[-*+]\s+/, "• ")
    .replace(/\s+$/g, "");
}

// ---------------------------------------------------------------- chunks

export interface ChunkLine { text: string; heading: number; ov: string; blank?: boolean }

/** Tidies Markdown links that a chunk boundary cut in half, so the text reads cleanly. */
function tidyEdges(md: string): string {
  return md
    .replace(/^[^\s[\]()]*[/.][^\s[\]()]*\)/, "") // starts inside a link's URL
    .replace(/^([^[\]\n]*)\]\([^)\n]*\)/, "$1") // starts inside a link's text
    .replace(/\]\([^)\n]*$/, "") // ends inside a link's URL
    .replace(/\[([^\]\n]*)$/, "$1"); // ends inside a link's text
}

/** A chunk's Markdown as readable lines. `ov` is the part of the line repeated from the previous chunk (token overlap). */
export function chunkLines(md: string, overlapChars = 0): ChunkLine[] {
  const out: ChunkLine[] = [];
  const MARK = "\u0001";
  let src = md;
  if (overlapChars > 0 && overlapChars < md.length) {
    // Never split a link: a cut inside one moves to the link's end.
    let cut = overlapChars;
    for (const m of md.matchAll(/!?\[([^\]\n]*)\]\([^)\n]*\)/g)) {
      const a = m.index ?? 0;
      const textEnd = a + m[0].indexOf("](");
      if (cut > textEnd && cut < a + m[0].length) cut = a + m[0].length;
    }
    src = md.slice(0, cut) + MARK + md.slice(cut);
  } else if (overlapChars >= md.length && md) {
    src = md + MARK;
  }
  src = tidyEdges(src);
  let inOv = src.includes(MARK);
  for (const raw of src.split("\n")) {
    const plain = raw.replace(MARK, "");
    if (!plain.trim() || /^\s*\|?\s*:?-{2,}/.test(plain)) {
      if (raw.includes(MARK)) inOv = false;
      if (!plain.trim() && out.length && !out[out.length - 1].blank) out.push({ text: "", heading: 0, ov: "", blank: true });
      continue;
    }
    const m = /^(#{1,6})\s/.exec(plain);
    const heading = m ? Math.min(m[1].length, 3) : 0;
    if (raw.includes(MARK)) {
      const r = readable(raw).split(MARK);
      inOv = false;
      out.push({ text: r[1] ?? "", heading, ov: r[0] });
    } else if (inOv) {
      out.push({ text: "", heading, ov: readable(raw) });
    } else {
      out.push({ text: readable(raw), heading, ov: "" });
    }
  }
  while (out.length && out[out.length - 1].blank) out.pop();
  return out;
}

export const WARN_LABELS: Record<string, string> = {
  too_long: "Too long",
  too_short: "Too short",
  mostly_links: "Mostly links",
  no_heading: "No heading context",
  question_split: "Question cut from its answer",
  fact_split: "Fact cut in two",
};
