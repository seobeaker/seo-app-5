"""run_check with the network swapped out, plus an optional real-browser run against the local test site."""
import os

import pytest

from app import analysis
from app.service import run_check, validate_url
from tests.site import server

RAW_HTML = server.JS


def raw_ok(html=RAW_HTML, status=200, blocked=None):
    async def f(url, ua, t):
        return {"ok": status < 400 and not blocked, "status": status, "final_url": url,
                "redirects": [{"status": status, "url": url}], "headers": {"x-robots-tag": None},
                "all_headers": {}, "html": html, "bytes": len(html), "elapsed": 0.1, "error": None,
                "blocked": blocked, "content_type": "text/html"}
    return f


def render_ok(html):
    async def f(url, ua, t, s):
        from app.render import markdown_from_html
        return {"ok": True, "status": 200, "html": html, "markdown": markdown_from_html(html, url),
                "final_url": url, "elapsed": 1.0, "attempts": 1, "error": None, "timed_out": False}
    return f


async def render_timeout(url, ua, t, s):
    return {"ok": False, "status": None, "html": None, "markdown": None, "final_url": None, "elapsed": 30,
            "attempts": 1, "error": "The page did not reach DOM-ready within 30 s", "timed_out": True}


async def robots_403(url, ua, t):
    return {"url": url, "final_url": url, "status": 403, "readable": False, "no_file": False,
            "reason": "robots.txt answered HTTP 403 (access refused)", "text": None, "redirects": [],
            "elapsed": 0.1, "truncated": False}


async def robots_ok(url, ua, t):
    return {"url": url, "final_url": url, "status": 200, "readable": True, "no_file": False, "reason": None,
            "text": server.ROBOTS, "redirects": [], "elapsed": 0.1, "truncated": False}


RENDERED = RAW_HTML.replace('<div id="faq-root"></div>',
                            '<div id="faq-root"><h2>Frequently asked questions</h2><p>Around their first birthday, or within six months of the first tooth.</p>'
                            '<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script></div>')


def test_validate_url():
    assert validate_url("brightsmile dental kids")
    assert validate_url("ftp://x.com")
    assert validate_url("https://nodot")
    assert validate_url("https://example.com/page") is None


async def test_full_result():
    r = await run_check("https://example.com/js", render_fn=render_ok(RENDERED), raw_fn=raw_ok(), robots_fn=robots_ok)
    assert r["state"] == "ok"
    assert r["diff"]["words_js_only"] > 0 and 0 < r["diff"]["pct_js_only"] < 100
    assert r["chunks"]["methods"]["structure"]["ok"] and r["chunks"]["methods"]["tokens"]["ok"]
    assert r["chunks"]["methods"]["semantic"]["ok"] is False and r["steps"]["chunks"]["ok"]
    heads = {h["text"]: h["in_raw"] for h in r["facts"]["headings"]}
    assert heads["Kids dentist in Richmond"] and not heads["Frequently asked questions"]
    found = {(i["format"], i["type"]): i["found"] for i in r["schema"]["items"]}
    assert found[("JSON-LD", "Dentist")] == "both"
    assert found[("JSON-LD", "FAQPage")] == "js_only"
    assert found[("Microdata", "BreadcrumbList")] == "both"
    gpt = next(b for b in r["robots"]["bots"] if b["name"] == "GPTBot")
    assert gpt["verdict"] == "blocked" and gpt["rule"] == "Disallow: /"
    ge = next(b for b in r["robots"]["bots"] if b["name"] == "Google-Extended")
    assert ge["label"] == "Opted out"


async def test_timeout_keeps_partial_results_and_unknown_bots():
    r = await run_check("https://example.com/js", render_fn=render_timeout, raw_fn=raw_ok(), robots_fn=robots_403)
    assert r["state"] == "timeout"
    assert r["raw"]["html"] and r["facts"]["raw"]["title"] == "JS clinic page"
    assert r["markdown"]["raw"]["full"] and r["markdown"]["rendered"] is None
    assert r["diff"]["pct_js_only"] is None
    assert all(b["verdict"] == "unknown" for b in r["robots"]["bots"])
    assert r["steps"]["robots"]["ok"] is False and "403" in r["steps"]["robots"]["error"]


async def test_blocked_state():
    r = await run_check("https://example.com/x", render_fn=render_timeout,
                        raw_fn=raw_ok(server.CHALLENGE, 403, "Cloudflare bot challenge"), robots_fn=robots_ok)
    assert r["state"] == "blocked" and r["robots"]["bots"][0]["verdict"] == "blocked"


async def test_render_crash_does_not_lose_raw():
    async def boom(*a):
        raise RuntimeError("browser missing")
    r = await run_check("https://example.com/js", render_fn=boom, raw_fn=raw_ok(), robots_fn=robots_ok)
    assert r["state"] == "partial" and "browser missing" in r["steps"]["render"]["error"]
    assert r["facts"]["raw"]["title"]


def test_diff_counts_whole_page():
    d = analysis.diff_markdown("# Title\n\nAlpha beta gamma.", "# Title\n\nAlpha beta gamma.\n\nDelta epsilon.")
    assert d["words_rendered"] == 6 and d["words_js_only"] == 2 and d["pct_js_only"] == pytest.approx(33.3)


def test_one_changed_word_does_not_lose_a_whole_block():
    # Regression: a long nav block where JS changes one word used to count every word of the block as
    # "gone after rendering".
    nav = " ".join(f"[Link {i}](/p{i})" for i in range(60))
    raw = f"Skip to content\n{nav}\n\nMain text stays the same."
    ren = f"{nav.replace('Link 30', 'Item 30')}\n\nMain text stays the same."
    d = analysis.diff_markdown(raw, ren)
    # Only "skip to content" is gone ("link" still appears elsewhere, so it counts as moved).
    assert d["words_removed"] == 3
    assert d["words_js_only"] == 1  # the new "item"
    assert d["removed"][0]["text"] == "Skip to content"


def test_moved_text_is_not_added_or_removed():
    d = analysis.diff_markdown("Alpha beta gamma.\n\nDelta epsilon zeta.", "Delta epsilon zeta.\n\nAlpha beta gamma.")
    assert d["words_js_only"] == 0 and d["words_removed"] == 0


def test_index_signals():
    s = analysis.index_signals("index, follow", "googlebot: noindex, nosnippet", {})
    assert s["noindex"] and s["nosnippet"] and s["summary"] == "noindex, follow"


@pytest.mark.skipif(not os.getenv("RUN_BROWSER_TESTS"), reason="set RUN_BROWSER_TESTS=1 to render in a real browser")
async def test_real_browser_against_local_site():
    srv = server.start()
    base = f"http://localhost:{srv.server_port}"
    try:
        r = await run_check(f"{base}/old")
        assert r["state"] == "ok" and r["raw"]["redirects"][0]["status"] == 301
        assert r["diff"]["pct_js_only"] > 50
        assert any(i["type"] == "FAQPage" and i["found"] == "js_only" for i in r["schema"]["items"])
        r = await run_check(f"{base}/blocked")
        assert r["state"] == "blocked"
        r = await run_check(f"{base}/static")
        assert r["state"] == "ok" and r["diff"]["pct_js_only"] == 0
    finally:
        srv.shutdown()


@pytest.mark.skipif(not os.getenv("RUN_BROWSER_TESTS"), reason="set RUN_BROWSER_TESTS=1 to render in a real browser")
async def test_real_browser_swapped_text_is_reported_as_removed():
    srv = server.start()
    try:
        r = await run_check(f"http://localhost:{srv.server_port}/swap")
        d = r["diff"]
        assert d["words_removed"] == 6  # "Loading our latest prices, please wait."
        assert d["removed"][0]["text"].startswith("Loading our latest prices")
        assert d["words_js_only"] > 0
    finally:
        srv.shutdown()
