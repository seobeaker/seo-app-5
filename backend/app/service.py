"""Runs one check: raw fetch first, then robots.txt and the browser render together, then analysis.

Every step records its own error, so one failure never loses the others' results.
"""
from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

from . import analysis, chunking, robots
from .config import get_settings, load_bots
from .fetch_raw import detect_block, fetch_raw


def validate_url(url: str) -> str | None:
    """Returns an error message, or None when the URL is usable."""
    url = (url or "").strip()
    try:
        p = urlsplit(url)
    except ValueError:
        return "That isn't a web address."
    if p.scheme not in ("http", "https") or not p.hostname:
        return "That isn't a full web address. Include https:// and a domain, for example https://example.com/page."
    if "." not in p.hostname and p.hostname != "localhost":
        return "The domain needs a dot, for example example.com."
    return None


def _step(ok: bool | None, elapsed=None, error=None, **extra) -> dict:
    return {"ok": ok, "elapsed": elapsed, "error": error, **extra}


def _cap(html: str | None, limit: int) -> tuple[str | None, bool]:
    if html is None:
        return None, False
    b = html.encode("utf-8", errors="replace")
    if len(b) <= limit:
        return html, False
    return b[:limit].decode("utf-8", errors="ignore"), True


async def run_check(url: str, render_fn=None, raw_fn=None, robots_fn=None) -> dict:
    """render_fn / raw_fn / robots_fn can be swapped in tests."""
    from .render import markdown_from_html, render  # imported here so tests can run without a browser

    s = get_settings()
    url = url.strip()
    started = time.perf_counter()
    bots = load_bots()
    steps: dict = {}

    # 1. Raw HTML, on its own and first.
    raw = await (raw_fn or fetch_raw)(url, s.user_agent, s.raw_timeout_s)
    steps["raw"] = _step(raw["ok"], raw["elapsed"], raw["error"] or raw["blocked"])
    page_url = raw["final_url"] or url

    # 2. robots.txt and the render run at the same time.
    async def do_robots():
        return await (robots_fn or robots.fetch)(page_url, s.user_agent, s.robots_timeout_s)

    async def do_render():
        return await (render_fn or render)(url, s.user_agent, s.render_timeout_s, s.render_settle_s)

    rob_res, ren = await asyncio.gather(do_robots(), do_render(), return_exceptions=True)
    if isinstance(rob_res, BaseException):
        rob_res = {"url": robots.robots_url_for(page_url), "final_url": None, "status": None, "readable": False,
                   "no_file": False, "reason": f"robots.txt check failed: {type(rob_res).__name__}", "text": None,
                   "redirects": [], "elapsed": None, "truncated": False}
    if isinstance(ren, BaseException):
        ren = {"ok": False, "status": None, "html": None, "markdown": None, "final_url": None, "elapsed": None,
               "attempts": 1, "error": f"{type(ren).__name__}: {ren}", "timed_out": False}
    access = robots.evaluate(rob_res, page_url, bots)
    steps["robots"] = _step(rob_res["readable"], rob_res["elapsed"], None if rob_res["readable"] else rob_res["reason"])

    ren_blocked = detect_block(ren.get("status"), ren.get("html") or "", {}) if ren.get("html") else None
    steps["render"] = _step(ren["ok"] and not ren_blocked, ren["elapsed"], ren["error"] or ren_blocked,
                            attempts=ren["attempts"], timed_out=ren["timed_out"])

    # 3. Markdown for both versions.
    md_raw = None
    if raw["html"]:
        try:
            md_raw = markdown_from_html(raw["html"], page_url)
            steps["markdown"] = _step(True)
        except Exception as e:
            steps["markdown"] = _step(False, error=f"Markdown from raw HTML failed: {type(e).__name__}")
    md_ren = ren["markdown"] if ren["ok"] else None

    # 4. Facts, headings, schema, diff. Each in its own try.
    raw_doc = analysis.parse_html(raw["html"])
    ren_doc = analysis.parse_html(ren["html"]) if ren["ok"] else None
    facts: dict = {}
    try:
        fr = analysis.head_facts(raw_doc) if raw_doc is not None else {}
        fn = analysis.head_facts(ren_doc) if ren_doc is not None else None
        xrt = raw["headers"].get("x-robots-tag") if raw["headers"] else None
        facts = {
            "raw": fr, "rendered": fn,
            "headings": analysis.compare_headings(fr.get("headings", []), fn["headings"]) if fn
            else [{**h, "in_raw": True} for h in fr.get("headings", [])],
            "index": analysis.index_signals(
                (fn or fr).get("robots") if fn and fn.get("robots") else fr.get("robots"), xrt,
                (fn or fr).get("bot_robots") or {}),
            "x_robots_tag": xrt,
        }
        steps["facts"] = _step(bool(fr))
    except Exception as e:
        steps["facts"] = _step(False, error=f"Page facts failed: {type(e).__name__}: {e}")

    schema: dict = {"items": [], "raw_blocks": [], "rendered_blocks": [], "errors": []}
    try:
        ld_raw, blocks_raw, err_raw = analysis.jsonld(raw_doc)
        md_items_raw, err_md_raw = analysis.microdata_rdfa(raw["html"], page_url)
        ren_items = None
        blocks_ren, err_ren = [], []
        if ren_doc is not None:
            ld_ren, blocks_ren, err_ren = analysis.jsonld(ren_doc)
            md_items_ren, err_md_ren = analysis.microdata_rdfa(ren["html"], page_url)
            ren_items = ld_ren + md_items_ren
            err_ren += err_md_ren
        schema = {
            "items": analysis.compare_schema(ld_raw + md_items_raw, ren_items),
            "raw_blocks": blocks_raw, "rendered_blocks": blocks_ren,
            "errors": sorted(set(err_raw + err_md_raw + [f"Rendered: {e}" for e in err_ren])),
            "rendered_checked": ren_items is not None,
        }
        steps["schema"] = _step(True)
    except Exception as e:
        schema["errors"].append(f"Schema check failed: {type(e).__name__}: {e}")
        steps["schema"] = _step(False, error=schema["errors"][-1])

    diff = analysis.diff_markdown(md_raw["full"] if md_raw else "", md_ren["full"] if md_ren else None)

    chunks = None
    if md_raw and md_raw.get("full"):
        t0 = time.perf_counter()
        try:
            chunks = await asyncio.to_thread(chunking.chunk_page, md_raw["full"])
            steps["chunks"] = _step(True, round(time.perf_counter() - t0, 2))
        except Exception as e:
            steps["chunks"] = _step(False, error=f"Chunking failed: {type(e).__name__}: {e}")

    raw_html, raw_cut = _cap(raw["html"], s.max_html_bytes)
    ren_html, ren_cut = _cap(ren["html"] if ren["ok"] else None, s.max_html_bytes)

    # Overall state for the UI.
    if raw["blocked"]:
        state = "blocked"
    elif not raw["html"] and not ren["ok"]:
        state = "error"
    elif ren["timed_out"] and not ren["ok"]:
        state = "timeout"
    elif not ren["ok"] or ren_blocked:
        state = "partial"
    elif not raw["html"]:
        state = "partial"
    else:
        state = "ok"

    return {
        "url": url,
        "final_url": page_url,
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "elapsed": round(time.perf_counter() - started, 2),
        "state": state,
        "steps": steps,
        "settings": {"render_timeout_s": s.render_timeout_s, "settle_s": s.render_settle_s,
                     "user_agent": s.user_agent},
        "raw": {
            "status": raw["status"], "redirects": raw["redirects"], "headers": raw["headers"],
            "content_type": raw["content_type"], "bytes": raw["bytes"], "html": raw_html, "truncated": raw_cut,
            "elapsed": raw["elapsed"], "error": raw["error"], "blocked": raw["blocked"],
        },
        "rendered": {
            "ok": ren["ok"], "status": ren["status"], "final_url": ren["final_url"],
            "bytes": len(ren["html"].encode("utf-8", errors="replace")) if ren["ok"] and ren["html"] else None,
            "html": ren_html, "truncated": ren_cut, "elapsed": ren["elapsed"], "attempts": ren["attempts"],
            "error": ren["error"], "timed_out": ren["timed_out"], "blocked": ren_blocked,
        },
        "markdown": {"raw": md_raw, "rendered": md_ren},
        "diff": diff,
        "chunks": chunks,
        "facts": facts,
        "schema": schema,
        "robots": access,
    }
