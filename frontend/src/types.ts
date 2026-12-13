export interface Step { ok: boolean | null; elapsed: number | null; error: string | null; attempts?: number; timed_out?: boolean }
export interface Hop { status: number; url: string }
export interface Heading { level: number; text: string; in_raw?: boolean }
export interface HeadFacts {
  title: string | null; description: string | null; canonical: string | null; canonical_count: number;
  robots: string | null; bot_robots: Record<string, string>; lang: string | null; og: Record<string, string>;
  hreflang_count: number; nosnippet_elements: number; headings: Heading[];
}
export interface IndexSignals { noindex: boolean; nofollow: boolean; nosnippet: boolean; noai: boolean; noimageai: boolean; summary: string }
export interface SchemaItem {
  type: string; parent: string | null; properties: string[]; depth: number; format: string; source: string;
  count: number; found: "both" | "raw_only" | "js_only"; js_properties?: string[];
}
export interface JsonBlock { n: number; where: string; valid: boolean; types?: string[]; json: string }
export interface BotResult {
  name: string; token: string; operator: string | null; purpose: string | null; note: string | null;
  verdict: "allowed" | "blocked" | "unknown"; label: string; group?: string[]; falls_back?: boolean;
  rule?: string | null; rule_line?: number | null; group_line?: number; reason?: string | null;
}
export interface DiffLine { text: string; added: boolean; words: number; new_words?: number }
export interface Diff {
  available: boolean; words_raw: number; words_rendered: number | null; words_js_only: number | null;
  words_in_both?: number; pct_js_only: number | null; blocks: { lines: DiffLine[]; added: boolean }[];
  removed: { text: string; words: number; line_words?: number }[]; words_removed?: number;
}
export interface ChunkWarning { kind: string; text: string }
export interface Chunk {
  n: number; path: string[]; path_is_nearest?: boolean; also: string[]; text: string; words: number; tokens: number | null;
  overlap_chars?: number; warnings: ChunkWarning[];
}
export interface ChunkMethod {
  ok: boolean; label: string; error: string | null; settings: Record<string, string | number | boolean | null>;
  chunks: Chunk[];
  summary: { count: number; warnings: Record<string, number>; chunks_with_warnings: number; avg_words: number; avg_tokens: number | null } | null;
}
export interface SplitItem { kind: "fact" | "answer"; text: string; answer?: string | null; split_in: string[]; of: number }
export interface Chunks {
  source: string; truncated: boolean; tokenizer: string | null; key_items: number;
  methods: Record<"structure" | "tokens" | "semantic", ChunkMethod>;
  split_everywhere: SplitItem[]; split_everywhere_total: number;
}
export interface Markdown { full: string; fit: string }
export interface CheckResult {
  url: string; final_url: string; checked_at: string; elapsed: number;
  state: "ok" | "partial" | "timeout" | "blocked" | "error";
  steps: Record<string, Step>;
  settings: { render_timeout_s: number; settle_s: number; user_agent: string };
  raw: { status: number | null; redirects: Hop[]; headers: Record<string, string | null>; content_type: string | null;
    bytes: number; html: string | null; truncated: boolean; elapsed: number | null; error: string | null; blocked: string | null };
  rendered: { ok: boolean; status: number | null; final_url: string | null; bytes: number | null; html: string | null;
    truncated: boolean; elapsed: number | null; attempts: number; error: string | null; timed_out: boolean; blocked: string | null };
  markdown: { raw: Markdown | null; rendered: Markdown | null };
  diff: Diff;
  chunks?: Chunks | null;
  history_id?: number | null;
  history_error?: string;
  facts: { raw: HeadFacts | Record<string, never>; rendered: HeadFacts | null; headings: Heading[]; index: IndexSignals; x_robots_tag: string | null };
  schema: { items: SchemaItem[]; raw_blocks: JsonBlock[]; rendered_blocks: JsonBlock[]; errors: string[]; rendered_checked?: boolean };
  robots: {
    url: string; final_url: string | null; status: number | null; readable: boolean; no_file: boolean; reason: string | null;
    text: string | null; redirects: Hop[]; path: string; sitemaps: string[]; bots: BotResult[]; googlebot: BotResult | null; line_count: number;
  };
}
export interface Health { ok: boolean; crawl4ai: string | null; playwright: string | null; render_timeout_s: number; settle_s: number }

export interface HistoryRow {
  id: number; url: string; final_url: string | null; label: string; pinned: boolean; created_at: string; opened_at: string;
  state: CheckResult["state"] | null; elapsed: number | null; pct_js_only: number | null; words_raw: number | null;
  words_rendered: number | null; bots_blocked: number | null; bots_total: number | null;
  light: "good" | "check" | "problem" | null; title: string | null; size_bytes: number;
}
export interface HistoryList { checks: HistoryRow[]; stored_bytes: number; file_bytes: number; path: string }
export interface HistoryEntry extends HistoryRow { result: CheckResult }
