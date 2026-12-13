# Search Lab: AI Bot View

Enter one URL and see the page the way an AI crawler or RAG retriever sees it. Most of them (GPTBot,
ClaudeBot, PerplexityBot) read the raw HTML and never run JavaScript, so anything a page adds with
JavaScript is invisible to them. The app fetches the page twice, once as plain HTML and once in a real
browser, and shows the difference. No API keys, nothing saved.

![Screenshot](docs/screenshot.png)

- **Verdict:** a traffic light and one plain sentence, for example "AI bots can read 94% of this page.
  6% (278 words) only shows up after JavaScript runs, so bots miss it." Green is under 5% of the text
  needing JavaScript, amber 5% to 19%, red 20% or more. A blocked crawler, noindex, AI bots blocked in
  robots.txt or structured data that needs JavaScript are listed under it and can raise the colour.
- **What the bot reads:** exactly what an AI bot gets: the raw HTML (no JavaScript) turned into text,
  with menus and footers in amber (tick **Hide menus and footers** to drop them). Lines that JavaScript
  replaces for people, so only bots see them, are underlined. Under it, **Bots miss this** lists the
  text that only appears after JavaScript runs, with its word count. If the browser load fails, the
  card still shows what the bot gets.
- **The numbers:** the share of the page's words that only appear after JavaScript, words that
  JavaScript swaps out (with examples), and tiles for status, AI bots allowed, index signals,
  headings, schema types and size.
- **Raw HTML:** what a plain HTTP request gets (scripts and styles can be folded).
- **Rendered HTML:** the DOM after Chromium ran the page's JavaScript, with new lines marked `+`.
- **Markdown:** the whole page converted to Markdown (from rendered or raw HTML), with boilerplate
  blocks highlighted and labelled (header and navigation, menus and related links, cookie notice,
  footer) and the boilerplate share of words. Boilerplate is what Crawl4AI's content filter drops;
  tick **Hide boilerplate** to see only the main content a RAG retriever would likely keep. Copy or
  download as `.md`.
- **Diff:** text that only exists after JavaScript is highlighted, inline or side by side, and text that
  disappears after rendering is listed too.
- **Page facts:** redirect chain, key headers, title, meta description, canonical, meta robots,
  X-Robots-Tag, lang, Open Graph, hreflang, and the headings outline marked raw or "only after JS".
- **Schema:** JSON-LD, Microdata and RDFa types and properties, marked as in the raw HTML, only after
  JavaScript, or removed by JavaScript. Invalid JSON-LD is reported.
- **AI-bot access:** robots.txt checked for GPTBot, ClaudeBot, PerplexityBot and Google-Extended, with
  the deciding rule, sitemaps, Googlebot's result and page-level signals (noindex, nosnippet,
  data-nosnippet).
- **Chunks:** what the bot gets (the raw HTML as Markdown) cut into pieces three common ways, the way a
  retrieval (RAG) system might, with warnings and a check of which facts and answers get split.
  It is an example: real AI systems chunk differently. See [Chunks](#chunks) below.

Tech: Python FastAPI + [Crawl4AI](https://github.com/unclecode/crawl4ai) (Playwright Chromium) + lxml +
extruct for the backend, React + TypeScript + Vite for the frontend, Caddy in Docker. The same layout
as the other Search Lab apps.

## 1. Start it (Docker, simplest)

Open Docker Desktop first, then in Terminal:

```bash
cd ~/Documents/SEO_Apps          # or wherever you keep the apps
git clone https://github.com/seobeaker/seo-app-5.git
cd seo-app-5
docker compose up -d --build
```

Open **http://localhost:8084**. It uses 8084 so it can run next to the other apps (8080 to 8083).
The first build downloads Playwright's image with Chromium (about 1 GB), so it takes a few minutes.
After that you can start and stop it from Docker Desktop.

## 2. Run without Docker (while developing)

Needs Python 3.11+ and Node 20+.

```bash
# Terminal 1, the API
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium        # once: downloads the browser Crawl4AI drives
uvicorn app.main:app --reload --port 8004
```

```bash
# Terminal 2, the web app
cd frontend
npm install
npm run dev
```

Open http://localhost:5177.

## How a check works

1. **Raw HTML first**, on its own: a plain HTTP request with a desktop Chrome User-Agent, following up to
   10 redirects. A 401/403/429 answer or a bot-challenge page (Cloudflare, Imperva, DataDome,
   PerimeterX and a few more) marks the result **Blocked**.
2. **robots.txt and the browser render run together.**
   - robots.txt is fetched for the exact host of the final URL, following up to 5 redirects.
     404 or 410 means there is no file, so every bot is allowed. 401, 403, 429, 5xx, a timeout, a
     non-text file, an HTML page or a redirect loop means it **could not be read**: every bot is then
     **Unknown** (not Allowed), with a warning in the summary and on the tab.
   - The render uses Crawl4AI with headless Chromium. Images, media, fonts, ads and common tracking
     scripts are skipped. It waits for DOM-ready plus 2.5 seconds, not for "network idle" (chat
     widgets and analytics can keep the network busy forever), with a 30 second limit. Known cookie
     and consent banners (CMPs such as OneTrust and Cookiebot) are removed before the HTML is captured.
     Other overlays, sticky headers and menus are left alone, so their text isn't counted as lost. A failed render is retried once, but not
     after a timeout, so a slow page gives up after about 30 seconds.
3. **Markdown** is made for both versions with Crawl4AI: full, and "fit" (boilerplate removed).
4. **Analysis:** page facts, headings, schema and the text diff. Each step keeps its own error, so a
   failed render still shows the raw HTML, page facts, raw schema and AI-bot access (a **Partial
   result**).

### The "% only after JavaScript" number

Both versions are turned into full-page Markdown and split into words. The two word lists are lined up
in order, word by word, so only the words that really differ are counted. A run of words that is new
in the rendered page but appears elsewhere in the raw text was moved, not added. The percentage is
words only after JavaScript divided by all words of the rendered page (nav and footer included).

Words the other way round, in the raw HTML but not in the rendered page, are counted the same way and
listed at the bottom of the Diff tab. They are real: the page's own JavaScript replaced or removed
them (for example a "loading" message, a server-rendered price that the script re-renders, or a
`<noscript>` notice).

### robots.txt rules

The parser follows Google's documented rules (RFC 9309), not Python's `urllib.robotparser`:
a bot uses the groups whose `User-agent` equals its token (several such groups are merged), otherwise
the `*` group; `*` is a wildcard and `$` anchors the end; the longest matching path wins and `Allow`
wins a tie; an empty `Disallow:` allows everything; `/robots.txt` itself is always allowed.
Google-Extended isn't a crawler: Googlebot fetches the page and honours the token, so a block shows
as **Opted out**.

### Adding more bots

The bot list lives in `backend/app/bots.json`, not in the web app. OAI-SearchBot, Claude-SearchBot,
CCBot and Applebot-Extended are already there, switched off. Set `"enabled": true` on any of them (or
add a new entry) and restart the backend (`docker compose up -d --build`). A Settings page for this
is planned for a later version.

## Past checks and theme

Every check is saved on your computer (SQLite in `data/app.db` in the app folder; Docker maps that folder
in, so checks survive rebuilds). The clock icon in the left rail opens **Past checks**: search by URL or
label, filter by verdict and date, pin, rename, delete, **Open** (shows the saved result exactly as it was,
nothing is fetched) and **Re-run** (checks the page fresh and keeps the old result as its own entry).
A check is about 0.1 to 1 MB compressed, because it keeps both versions of the HTML.

The sun icon at the bottom of the rail switches light and dark, the same as the other Search Lab apps
(it shares their saved setting).

## Chunks

The Chunks tab splits the bot's Markdown (from the raw HTML, the same text as "What the bot reads")
three ways. Defaults are fixed for now:

| View | How it cuts |
| --- | --- |
| By headings | A new chunk at every H1 to H3. Sections over 300 words split at paragraph breaks; pieces under 40 words join a neighbour; tables and lists stay whole up to 600 words. |
| By tokens | Every 256 tokens with 26 tokens (about 10%) of overlap, ignoring headings and sentences. Tokens are counted with tiktoken's `o200k_base` (the GPT-4o tokenizer); its vocabulary ships with Crawl4AI's dependencies, so nothing is downloaded. |
| By meaning | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) runs on your machine (ONNX through `fastembed`, no API key). Each sentence is compared with the next; the chunk is cut at the sharpest 10% of drops in similarity, keeping chunks between 40 and 300 words. Sentences are kept under 150 words because the model reads at most 256 word pieces. |

Each chunk shows its heading path, text, words and tokens, and any warnings: too long (over 512
tokens), too short (under 40 words), mostly links, no heading inside, a question heading whose answer
starts in the next chunk, and a fact (a sentence with a number, price, percentage or date) cut in two.
"Split in more than one way" lists the facts and question answers that 2 or 3 of the views cut.

**The model.** Docker downloads it (about 90 MB) while building the image, so the image grows by about
170 MB in all (model plus ONNX Runtime), against about 1 GB for PyTorch. Without Docker it downloads
once, on first start, to `~/.cache/ai-bot-view-models` (set `FASTEMBED_CACHE_PATH` to change it). If it
can't be downloaded, "By meaning" shows why and the other two views still work.

## Settings

Nothing is required. To change a default, `cp .env.example .env` and edit it: render timeout, settle
time, fetch timeouts and the User-Agent.

## Things to know

- The page is fetched from your computer's IP. Sites behind bot protection may let you through but
  block AI crawlers that come from data-centre IPs, or the other way round.
- One check takes 5 to 15 seconds for most pages and up to about a minute for slow ones.
- Very large pages are cut to the first 3 MB of HTML per version (shown on the tab).
- The `+` marks in Rendered HTML compare lines of HTML, which works best on pages that aren't
  minified. The Diff tab compares text and is the one to trust.

## Tests

```bash
cd backend && pip install -r requirements-dev.txt && pytest
cd frontend && npm test
```

The backend tests use a small local test site (`backend/tests/site/server.py`) and need no internet.
`RUN_BROWSER_TESTS=1 pytest` also renders that site in a real browser.

More detail: [docs/PLAN.md](docs/PLAN.md).
