"""Plain HTTP fetch of the page (no JavaScript): what most AI crawlers and RAG retrievers receive."""
from __future__ import annotations

import re
import time
from urllib.parse import urljoin

import httpx

MAX_REDIRECTS = 10
KEY_HEADERS = ("content-type", "x-robots-tag", "cache-control", "last-modified", "content-language",
               "server", "vary", "link", "content-length", "age", "cf-mitigated")

CHALLENGE = [
    (re.compile(r"<title>\s*just a moment", re.I), "Cloudflare “Just a moment…” challenge"),
    (re.compile(r"cf-chl|challenge-platform|cf_chl_opt", re.I), "Cloudflare bot challenge"),
    (re.compile(r"<title>\s*attention required", re.I), "Cloudflare “Attention required” block"),
    (re.compile(r"_Incapsula_Resource|incapsula incident", re.I), "Imperva / Incapsula block"),
    (re.compile(r"px-captcha|perimeterx|human challenge", re.I), "PerimeterX / HUMAN challenge"),
    (re.compile(r"datadome|captcha-delivery\.com", re.I), "DataDome challenge"),
    (re.compile(r"<title>\s*access denied", re.I), "“Access denied” page"),
    (re.compile(r"sgcaptcha|/.well-known/sgcaptcha", re.I), "SiteGround captcha"),
]


def detect_block(status: int | None, html: str, headers: dict) -> str | None:
    """Return a reason when the response looks like a bot block or challenge rather than the page."""
    if headers.get("cf-mitigated") == "challenge":
        return "Cloudflare bot challenge (cf-mitigated: challenge)"
    sample = html[:30000] if html else ""
    for rx, label in CHALLENGE:
        if rx.search(sample):
            if status in (403, 429, 503) or len(sample) < 20000:
                return label
    if status in (401, 403):
        return f"HTTP {status}: access refused"
    if status == 429:
        return "HTTP 429: too many requests"
    return None


async def fetch_raw(url: str, user_agent: str, timeout: float) -> dict:
    start = time.perf_counter()
    out = {"ok": False, "status": None, "final_url": url, "redirects": [], "headers": {}, "all_headers": {},
           "html": None, "bytes": 0, "elapsed": None, "error": None, "blocked": None, "content_type": None}
    headers = {
        "User-Agent": user_agent,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-AU,en;q=0.9",
    }
    try:
        async with httpx.AsyncClient(follow_redirects=False, timeout=timeout, headers=headers) as client:
            cur = url
            seen = {cur}
            for _ in range(MAX_REDIRECTS + 1):
                r = await client.get(cur)
                if r.is_redirect:
                    nxt = urljoin(cur, r.headers.get("location", ""))
                    out["redirects"].append({"status": r.status_code, "url": cur})
                    if nxt in seen:
                        out["error"] = f"Redirect loop at {nxt}"
                        break
                    seen.add(nxt)
                    cur = nxt
                    continue
                out["status"] = r.status_code
                out["final_url"] = cur
                out["redirects"].append({"status": r.status_code, "url": cur})
                h = {k.lower(): v for k, v in r.headers.items()}
                out["all_headers"] = h
                out["headers"] = {k: h.get(k) for k in KEY_HEADERS}
                out["content_type"] = h.get("content-type")
                out["bytes"] = len(r.content)
                ctype = (h.get("content-type") or "").lower()
                if ctype and "html" not in ctype and "xml" not in ctype and "text/plain" not in ctype:
                    out["error"] = f"Not an HTML page (content-type {ctype})"
                    break
                out["html"] = r.text
                out["blocked"] = detect_block(r.status_code, r.text, h)
                out["ok"] = r.status_code < 400 and not out["blocked"]
                if r.status_code >= 400 and not out["blocked"]:
                    out["error"] = f"HTTP {r.status_code}"
                break
            else:
                out["error"] = f"More than {MAX_REDIRECTS} redirects"
    except httpx.TimeoutException:
        out["error"] = f"Raw fetch timed out after {timeout:.0f} s"
    except httpx.HTTPError as e:
        out["error"] = f"Could not connect: {type(e).__name__}: {e}"
    out["elapsed"] = round(time.perf_counter() - start, 2)
    return out
