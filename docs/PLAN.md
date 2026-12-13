# AI Bot View: plan

## v1 (this version)

One URL in, one JSON result out (`POST /api/check`), shown in the Search Lab theme in light and dark.

| Step | Code | Notes |
| --- | --- | --- |
| Raw fetch | `backend/app/fetch_raw.py` | httpx, manual redirects, block / challenge detection |
| robots.txt | `backend/app/robots.py` | own parser (RFC 9309 / Google rules), per-host fetch, Unknown when unreadable |
| Render | `backend/app/render.py` | Crawl4AI + Chromium, DOM-ready + settle, retry once, banners removed |
| Analysis | `backend/app/analysis.py` | head facts, headings, JSON-LD / Microdata / RDFa, Markdown diff |
| Orchestration | `backend/app/service.py` | per-step errors, overall state: ok, partial, timeout, blocked, error |
| Bot list | `backend/app/bots.json` | 4 bots on, 4 more ready to switch on |

States in the UI: loading (step list with timer), invalid URL, blocked (403 or challenge), timeout and
partial (raw HTML, page facts, raw schema and robots.txt still shown), error.

## Later

- **Chunks (done):** three example views (headings, tokens, meaning) of the raw-HTML Markdown, with warnings and a cross-check. See the README.
- **Settings page** to switch bots on and off and add new ones (writes `bots.json`).
- Question matching, saved history, several URLs or a sitemap, export: not planned for v1.
