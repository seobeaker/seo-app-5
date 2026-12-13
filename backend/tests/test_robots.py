import httpx
import pytest

from app import robots

TXT = """# sample
User-agent: *
Disallow: /admin/
Disallow: /cart
Allow: /cart/public$

User-agent: GPTBot
Disallow: /

User-agent: Google-Extended
User-agent: CCBot
Disallow: /

User-agent: ClaudeBot
Disallow: /private
Allow: /private/ok
Disallow: /*.pdf$

user-agent: gptbot
Allow: /blog/

Sitemap: https://example.com/sitemap.xml
"""

R = robots.parse(TXT)


def d(token, path):
    return robots.decide(R, token, path)


def test_own_group_and_merge():
    assert d("GPTBot", "/").verdict == "blocked"
    # Two GPTBot groups merge; the longer Allow wins for /blog/
    res = d("GPTBot", "/blog/post")
    assert res.verdict == "allowed" and res.rule.text() == "Allow: /blog/"


def test_fallback_to_star():
    res = d("PerplexityBot", "/admin/x")
    assert res.falls_back and res.verdict == "blocked" and res.rule.pattern == "/admin/"
    assert d("PerplexityBot", "/services").verdict == "allowed"


def test_multiple_agents_in_one_group():
    assert d("Google-Extended", "/anything").verdict == "blocked"
    assert d("CCBot", "/anything").verdict == "blocked"


def test_longest_match_and_wildcards():
    assert d("ClaudeBot", "/private/x").verdict == "blocked"
    assert d("ClaudeBot", "/private/ok/1").verdict == "allowed"
    assert d("ClaudeBot", "/files/a.pdf").verdict == "blocked"
    assert d("ClaudeBot", "/files/a.pdf?x=1").verdict == "allowed"  # $ anchors the end
    assert d("ClaudeBot", "/admin/").verdict == "allowed"  # own group, * rules don't apply


def test_end_anchor_and_tie():
    assert d("Bingbot", "/cart/public").verdict == "allowed"
    assert d("Bingbot", "/cart/public/x").verdict == "blocked"
    tie = robots.parse("User-agent: *\nDisallow: /page\nAllow: /page\n")
    assert robots.decide(tie, "X", "/page").verdict == "allowed"


def test_empty_disallow_and_no_star():
    r = robots.parse("User-agent: *\nDisallow:\n")
    assert robots.decide(r, "GPTBot", "/").verdict == "allowed"
    r = robots.parse("User-agent: Foo\nDisallow: /\n")
    res = robots.decide(r, "GPTBot", "/")
    assert res.verdict == "allowed" and res.group_agents == []


def test_robots_txt_always_allowed_and_sitemaps():
    r = robots.parse("User-agent: *\nDisallow: /\nSitemap: https://a.com/s.xml")
    assert robots.decide(r, "X", "/robots.txt").verdict == "allowed"
    assert r.sitemaps == ["https://a.com/s.xml"]
    assert R.sitemaps == ["https://example.com/sitemap.xml"]


def test_user_agent_with_version():
    r = robots.parse("User-agent: GPTBot/1.1\nDisallow: /\n")
    assert robots.decide(r, "GPTBot", "/").verdict == "blocked"


def test_percent_encoding():
    r = robots.parse("User-agent: *\nDisallow: /caf%C3%A9\n")
    assert robots.decide(r, "X", "/café").verdict == "blocked"


BOTS = [{"name": "GPTBot", "token": "GPTBot"},
        {"name": "Google-Extended", "token": "Google-Extended", "blocked_label": "Opted out"}]


def _client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), follow_redirects=False)


async def _fetch(handler):
    async with _client(handler) as c:
        return await robots.fetch("https://www.example.com/page", "UA", 5, client=c)


async def test_404_means_all_allowed():
    f = await _fetch(lambda req: httpx.Response(404))
    assert f["readable"] and f["no_file"]
    ev = robots.evaluate(f, "https://www.example.com/page", BOTS)
    assert all(b["verdict"] == "allowed" for b in ev["bots"])


@pytest.mark.parametrize("status", [403, 401, 429, 500, 503])
async def test_unreadable_statuses_give_unknown(status):
    f = await _fetch(lambda req: httpx.Response(status))
    assert not f["readable"] and str(status) in f["reason"]
    ev = robots.evaluate(f, "https://www.example.com/page", BOTS)
    assert all(b["verdict"] == "unknown" for b in ev["bots"])


async def test_html_and_non_text_are_unreadable():
    f = await _fetch(lambda req: httpx.Response(200, text="<!doctype html><html></html>", headers={"content-type": "text/html"}))
    assert not f["readable"]
    f = await _fetch(lambda req: httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"}))
    assert not f["readable"] and "not a text file" in f["reason"]


async def test_redirects_followed_and_loop_detected():
    def h(req):
        if req.url.host == "www.example.com":
            return httpx.Response(301, headers={"location": "https://example.com/robots.txt"})
        return httpx.Response(200, text="User-agent: GPTBot\nDisallow: /", headers={"content-type": "text/plain"})
    f = await _fetch(h)
    assert f["readable"] and f["final_url"] == "https://example.com/robots.txt" and len(f["redirects"]) == 1
    ev = robots.evaluate(f, "https://www.example.com/page", BOTS)
    assert ev["bots"][0]["verdict"] == "blocked" and ev["bots"][1]["label"] == "Allowed"

    def loop(req):
        nxt = "https://example.com/robots.txt" if req.url.host == "www.example.com" else "https://www.example.com/robots.txt"
        return httpx.Response(302, headers={"location": nxt})
    f = await _fetch(loop)
    assert not f["readable"] and "loop" in f["reason"].lower()


async def test_timeout_is_unknown():
    def h(req):
        raise httpx.ReadTimeout("slow", request=req)
    f = await _fetch(h)
    assert not f["readable"] and "timed out" in f["reason"]


def test_opted_out_label():
    f = {"readable": True, "no_file": False, "text": "User-agent: Google-Extended\nDisallow: /", "reason": None}
    ev = robots.evaluate(f, "https://x.com/", BOTS)
    assert ev["bots"][1]["label"] == "Opted out" and ev["googlebot"]["verdict"] == "allowed"
