"""Render a page in headless Chromium through Crawl4AI and return the DOM plus Markdown.

Images, media, fonts, ads and common tracking scripts are skipped. The render waits for DOM-ready
plus a short settle delay (not "network idle", which chat widgets and analytics can hold open), and
known cookie / consent banners are removed before the HTML is captured. A failed attempt is retried once.
"""
from __future__ import annotations

import asyncio
import os
import time

os.environ.setdefault("CRAWL4AI_NO_CLOUD_NOTICE", "1")

from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig  # noqa: E402
from crawl4ai.content_filter_strategy import PruningContentFilterLXML  # noqa: E402
from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator  # noqa: E402

try:  # crawl4ai >= 0.7
    from crawl4ai import LXMLWebScrapingStrategy  # noqa: E402
except ImportError:  # pragma: no cover
    LXMLWebScrapingStrategy = None  # type: ignore

SKIP_TYPES = {"image", "media", "font"}
TRACKERS = (
    "google-analytics.com", "googletagmanager.com", "doubleclick.net", "facebook.net", "connect.facebook",
    "hotjar.com", "clarity.ms", "segment.com", "segment.io", "mixpanel.com", "fullstory.com",
    "newrelic.com", "nr-data.net", "bat.bing.com", "snap.licdn.com", "ads-twitter.com", "analytics.tiktok.com",
    "criteo.", "taboola.com", "outbrain.com", "quantserve.com", "scorecardresearch.com", "adservice.google",
)


def _markdown_generator() -> DefaultMarkdownGenerator:
    return DefaultMarkdownGenerator(content_filter=PruningContentFilterLXML(), options={"ignore_images": True})


async def _route(route):
    req = route.request
    if req.resource_type in SKIP_TYPES or any(t in req.url for t in TRACKERS):
        await route.abort()
    else:
        await route.fallback()


async def _on_page(page, context=None, **_):
    await page.route("**/*", _route)
    return page


def markdown_from_html(html: str, url: str) -> dict:
    """Full and boilerplate-filtered Markdown for any HTML (used for the raw, non-JS version)."""
    cleaned = html
    if LXMLWebScrapingStrategy is not None:
        try:
            cleaned = LXMLWebScrapingStrategy().scrap(url, html).cleaned_html or html
        except Exception:
            cleaned = html
    md = _markdown_generator().generate_markdown(input_html=cleaned, base_url=url, citations=False)
    return {"full": md.raw_markdown or "", "fit": md.fit_markdown or ""}


def _short_error(msg: str) -> str:
    """Crawl4AI errors are long tracebacks; keep the line that says what went wrong."""
    lines = [l.strip() for l in msg.splitlines() if l.strip()]
    for l in lines:
        if "net::ERR" in l or l.startswith(("Error:", "Blocked")) or "anti-bot" in l.lower():
            return l[:300]
    for l in lines:
        if not l.startswith(("Unexpected error in", "Code context", "File ", "Traceback")) and not l[:1].isdigit():
            return l[:300]
    return "The browser render failed"


async def render(url: str, user_agent: str, timeout_s: float, settle_s: float) -> dict:
    """Returns {ok, status, html, markdown:{full,fit}, final_url, elapsed, attempts, error, timed_out}."""
    bc = BrowserConfig(headless=True, text_mode=True, avoid_ads=True, verbose=False, user_agent=user_agent,
                       viewport_width=1366, viewport_height=900)
    rc = CrawlerRunConfig(
        cache_mode=CacheMode.BYPASS,
        wait_until="domcontentloaded",
        delay_before_return_html=settle_s,
        page_timeout=int(timeout_s * 1000),
        # Only known cookie / consent banners (CMPs). Crawl4AI's generic overlay removal also deletes
        # sticky headers, menus and skip links, which made real page text look lost after rendering.
        remove_consent_popups=True,
        markdown_generator=_markdown_generator(),
        verbose=False,
    )
    out = {"ok": False, "status": None, "html": None, "markdown": None, "final_url": None,
           "elapsed": None, "attempts": 0, "error": None, "timed_out": False}
    start = time.perf_counter()
    try:
        async with AsyncWebCrawler(config=bc) as crawler:
            crawler.crawler_strategy.set_hook("on_page_context_created", _on_page)
            for attempt in (1, 2):
                out["attempts"] = attempt
                try:
                    r = await asyncio.wait_for(crawler.arun(url, config=rc), timeout=timeout_s + settle_s + 15)
                except asyncio.TimeoutError:
                    r = None
                    out["error"] = f"Render did not finish in {timeout_s:.0f} s"
                    out["timed_out"] = True
                if r is not None and r.success and r.html:
                    md = r.markdown
                    out.update(ok=True, status=r.status_code, html=r.html, final_url=r.redirected_url or r.url,
                               markdown={"full": md.raw_markdown or "", "fit": md.fit_markdown or ""},
                               error=None, timed_out=False)
                    break
                if r is not None:
                    msg = (r.error_message or "").strip()
                    out["status"] = r.status_code
                    out["timed_out"] = "timeout" in msg.lower()
                    out["error"] = (f"The page did not reach DOM-ready within {timeout_s:.0f} s"
                                    if out["timed_out"] else _short_error(msg))
                if out["timed_out"]:
                    break  # a second full wait would double the time; the raw results are already in
    except Exception as e:  # browser could not start, etc.
        out["error"] = f"{type(e).__name__}: {str(e).splitlines()[0][:400] if str(e) else ''}"
    out["elapsed"] = round(time.perf_counter() - start, 2)
    return out
