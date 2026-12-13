"""robots.txt: fetch for one exact host, parse into user-agent groups, and decide per bot.

The parser follows Google's documented behaviour (RFC 9309) rather than urllib.robotparser:
- a bot uses the group(s) whose User-agent equals its product token (case-insensitive), else `*`;
  several groups for the same token are merged;
- `*` matches any run of characters and `$` anchors the end of the path;
- the longest matching pattern wins, and Allow wins a tie;
- an empty `Disallow:` is not a rule; /robots.txt itself is always allowed.
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from urllib.parse import unquote, urljoin, urlsplit

import httpx

MAX_REDIRECTS = 5
MAX_BYTES = 500 * 1024  # Google reads the first 500 KiB


@dataclass
class Rule:
    allow: bool
    pattern: str
    line: int  # 1-based line number in robots.txt

    def text(self) -> str:
        return f"{'Allow' if self.allow else 'Disallow'}: {self.pattern}"


@dataclass
class Group:
    agents: list[str]
    rules: list[Rule] = field(default_factory=list)
    line: int = 0


@dataclass
class Robots:
    groups: list[Group]
    sitemaps: list[str]


_TOKEN = re.compile(r"[A-Za-z_\-]+")


def _agent_token(value: str) -> str:
    """'GPTBot/1.1 (+https://...)' -> 'gptbot'. '*' stays '*'."""
    value = value.strip()
    if value.startswith("*"):
        return "*"
    m = _TOKEN.match(value)
    return m.group(0).lower() if m else value.lower()


def parse(text: str) -> Robots:
    groups: list[Group] = []
    sitemaps: list[str] = []
    current: Group | None = None
    last_was_agent = False
    for n, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip().lower().replace("_", "-")
        value = value.strip()
        if key in ("user-agent", "useragent", "user agent"):
            if current is None or not last_was_agent:
                current = Group(agents=[], line=n)
                groups.append(current)
            current.agents.append(_agent_token(value))
            last_was_agent = True
        elif key in ("allow", "disallow"):
            last_was_agent = False
            if current is None:
                continue  # rules before any User-agent are ignored
            if value == "":
                continue  # "Disallow:" with no path means nothing is disallowed
            current.rules.append(Rule(allow=(key == "allow"), pattern=value, line=n))
        elif key == "sitemap":
            if value:
                sitemaps.append(value)
        else:
            # Other lines (crawl-delay, host, ...) don't end a user-agent run in Google's parser.
            pass
    return Robots(groups=groups, sitemaps=sitemaps)


def _norm(s: str) -> str:
    # Compare decoded paths so /caf%C3%A9 and /café match the same rule.
    try:
        return unquote(s)
    except Exception:
        return s


def _pattern_regex(pattern: str) -> re.Pattern[str]:
    anchored = pattern.endswith("$")
    body = pattern[:-1] if anchored else pattern
    rx = "".join(".*" if ch == "*" else re.escape(ch) for ch in _norm(body))
    return re.compile(rx + ("$" if anchored else ""), re.DOTALL)


def matches(pattern: str, path: str) -> bool:
    return _pattern_regex(pattern).match(_norm(path)) is not None


@dataclass
class Decision:
    verdict: str  # allowed | blocked
    group_agents: list[str]  # the User-agent values of the group used ([] = no group applies)
    falls_back: bool  # True when the bot has no group of its own and `*` is used
    rule: Rule | None
    group_line: int


def decide(robots: Robots, token: str, path: str) -> Decision:
    token_l = token.lower()
    own = [g for g in robots.groups if token_l in g.agents]
    falls_back = False
    groups = own
    if not groups:
        groups = [g for g in robots.groups if "*" in g.agents]
        falls_back = True
    if not groups:
        return Decision("allowed", [], True, None, 0)
    agents = ["*"] if falls_back else [token]
    rules = [r for g in groups for r in g.rules]
    if path.split("?", 1)[0] == "/robots.txt":
        return Decision("allowed", agents, falls_back, None, groups[0].line)
    best: Rule | None = None
    for r in rules:
        if not matches(r.pattern, path):
            continue
        if best is None or len(r.pattern) > len(best.pattern) or (
            len(r.pattern) == len(best.pattern) and r.allow and not best.allow
        ):
            best = r
    verdict = "allowed" if best is None or best.allow else "blocked"
    return Decision(verdict, agents, falls_back, best, groups[0].line)


def robots_url_for(url: str) -> str:
    p = urlsplit(url)
    return f"{p.scheme}://{p.netloc}/robots.txt"


def path_for(url: str) -> str:
    p = urlsplit(url)
    return (p.path or "/") + (f"?{p.query}" if p.query else "")


async def fetch(url: str, user_agent: str, timeout: float, client: httpx.AsyncClient | None = None) -> dict:
    """Fetch robots.txt for the exact host of `url`.

    Returns {url, final_url, status, readable, no_file, reason, text, redirects, elapsed}.
    readable=False means the rules could not be read and per-bot answers must be Unknown.
    """
    start = time.perf_counter()
    robots_url = robots_url_for(url)
    out = {"url": robots_url, "final_url": robots_url, "status": None, "readable": False, "no_file": False,
           "reason": None, "text": None, "redirects": [], "elapsed": None, "truncated": False}
    own = client is None
    client = client or httpx.AsyncClient(follow_redirects=False, timeout=timeout,
                                         headers={"User-Agent": user_agent, "Accept": "text/plain,*/*;q=0.8"})
    try:
        seen = {robots_url}
        cur = robots_url
        for _ in range(MAX_REDIRECTS + 1):
            r = await client.get(cur)
            out["status"] = r.status_code
            if r.is_redirect:
                nxt = urljoin(cur, r.headers.get("location", ""))
                out["redirects"].append({"status": r.status_code, "url": cur})
                if nxt in seen:
                    out["reason"] = f"Redirect loop at {nxt}"
                    return out
                seen.add(nxt)
                cur = nxt
                continue
            out["final_url"] = cur
            code = r.status_code
            if code in (404, 410):
                out.update(readable=True, no_file=True, text="",
                           reason=f"No robots.txt (HTTP {code}), so every bot is allowed")
                return out
            if code in (401, 403):
                out["reason"] = f"robots.txt answered HTTP {code} (access refused)"
                return out
            if code == 429:
                out["reason"] = "robots.txt answered HTTP 429 (rate limited)"
                return out
            if code >= 500:
                out["reason"] = f"robots.txt answered HTTP {code} (server error)"
                return out
            if code >= 400:
                out["reason"] = f"robots.txt answered HTTP {code}"
                return out
            ctype = r.headers.get("content-type", "").lower()
            body = r.content[:MAX_BYTES]
            out["truncated"] = len(r.content) > MAX_BYTES
            text = body.decode(r.encoding or "utf-8", errors="replace")
            head = text.lstrip()[:200].lower()
            if ctype and not ctype.startswith("text/"):
                out["reason"] = f"robots.txt is not a text file (content-type {ctype})"
                return out
            if head.startswith("<!doctype html") or head.startswith("<html") or "<head" in head:
                out["reason"] = "robots.txt returned an HTML page, not robots rules"
                out["text"] = text[:5000]
                return out
            out.update(readable=True, text=text)
            return out
        out["reason"] = f"More than {MAX_REDIRECTS} redirects"
        return out
    except httpx.TimeoutException:
        out["reason"] = f"robots.txt timed out after {timeout:.0f} s"
        return out
    except httpx.HTTPError as e:
        out["reason"] = f"robots.txt could not be fetched ({type(e).__name__}: {e})"
        return out
    finally:
        out["elapsed"] = round(time.perf_counter() - start, 2)
        if own:
            await client.aclose()


def evaluate(fetched: dict, page_url: str, bots: list[dict]) -> dict:
    """Combine the fetch result with the bot list into the AI-bot access section."""
    path = path_for(page_url)
    res = {**fetched, "path": path, "sitemaps": [], "bots": [], "googlebot": None, "line_count": 0}
    if not fetched["readable"]:
        res["bots"] = [{**_bot_meta(b), "verdict": "unknown", "label": "Unknown",
                        "reason": fetched["reason"]} for b in bots]
        return res
    robots = parse(fetched["text"] or "")
    res["sitemaps"] = robots.sitemaps
    res["line_count"] = len((fetched["text"] or "").splitlines())
    for b in bots + [{"name": "Googlebot", "token": "Googlebot"}]:
        d = decide(robots, b["token"], path)
        label = "Allowed" if d.verdict == "allowed" else b.get("blocked_label", "Blocked")
        row = {**_bot_meta(b), "verdict": d.verdict, "label": label,
               "group": d.group_agents, "falls_back": d.falls_back,
               "group_line": d.group_line,
               "rule": d.rule.text() if d.rule else None, "rule_line": d.rule.line if d.rule else None}
        if fetched["no_file"]:
            row["reason"] = fetched["reason"]
        elif not d.group_agents:
            row["reason"] = f"No group for {b['token']} and no User-agent: * group"
        elif d.rule is None:
            row["reason"] = "No rule in the group matches this path"
        if b["name"] == "Googlebot":
            res["googlebot"] = row
        else:
            res["bots"].append(row)
    return res


def _bot_meta(b: dict) -> dict:
    return {k: b.get(k) for k in ("name", "token", "operator", "purpose", "note")}
