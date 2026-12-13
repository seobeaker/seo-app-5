"""Everything computed from the HTML: page facts, headings, schema, and the raw vs rendered text diff."""
from __future__ import annotations

import difflib
import json
import re
from collections import Counter

import lxml.html
from lxml import etree

# ---------------------------------------------------------------- DOM helpers

def parse_html(html: str | None):
    if not html:
        return None
    try:
        return lxml.html.document_fromstring(html.encode("utf-8", errors="replace") if isinstance(html, str) else html)
    except (etree.ParserError, ValueError):
        return None


def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def _meta(doc, name: str) -> str | None:
    for el in doc.xpath("//meta[@name or @property]"):
        n = (el.get("name") or el.get("property") or "").strip().lower()
        if n == name:
            return _clean(el.get("content"))
    return None


def head_facts(doc) -> dict:
    """Title, description, canonical, robots metas, lang, Open Graph, headings and nosnippet markers."""
    if doc is None:
        return {}
    title_el = doc.find(".//title")
    canon = [el.get("href") for el in doc.xpath("//link[@rel]") if "canonical" in (el.get("rel") or "").lower().split()]
    og = {}
    for el in doc.xpath("//meta[@property]"):
        p = (el.get("property") or "").strip()
        if p.startswith("og:") and p not in og:
            og[p] = _clean(el.get("content"))
    hreflang = [el.get("hreflang") for el in doc.xpath("//link[@rel='alternate'][@hreflang]")]
    bot_metas = {}
    for el in doc.xpath("//meta[@name]"):
        n = (el.get("name") or "").strip().lower()
        if n in ("googlebot", "bingbot", "gptbot", "claudebot", "perplexitybot", "google-extended"):
            bot_metas[n] = _clean(el.get("content"))
    return {
        "title": _clean(title_el.text_content()) if title_el is not None else None,
        "description": _meta(doc, "description"),
        "canonical": canon[0].strip() if canon else None,
        "canonical_count": len(canon),
        "robots": _meta(doc, "robots"),
        "bot_robots": bot_metas,
        "lang": doc.getroottree().getroot().get("lang"),
        "og": og,
        "hreflang_count": len(hreflang),
        "nosnippet_elements": len(doc.xpath("//*[@data-nosnippet]")),
        "headings": headings(doc),
    }


def headings(doc) -> list[dict]:
    out = []
    for el in doc.iter("h1", "h2", "h3", "h4", "h5", "h6"):
        t = _clean(el.text_content())
        if t:
            out.append({"level": int(el.tag[1]), "text": t[:300]})
    return out


def _norm(s: str) -> str:
    return re.sub(r"[^\w]+", " ", s.lower()).strip()


def compare_headings(raw: list[dict], rendered: list[dict]) -> list[dict]:
    pool = Counter(_norm(h["text"]) for h in raw)
    out = []
    for h in rendered:
        k = _norm(h["text"])
        in_raw = pool[k] > 0
        if in_raw:
            pool[k] -= 1
        out.append({**h, "in_raw": in_raw})
    return out


def index_signals(meta_robots: str | None, x_robots: str | None, bot_metas: dict) -> dict:
    """Combine <meta name=robots> and X-Robots-Tag into flags."""
    parts = []
    for src in (meta_robots, x_robots, *bot_metas.values()):
        if src:
            for p in src.lower().split(","):
                p = p.strip()
                # X-Robots-Tag can be "googlebot: noindex"; keep the directive part.
                if ":" in p and not p.startswith(("max-", "unavailable_after")):
                    p = p.split(":", 1)[1].strip()
                parts.append(p)
    flags = set(parts)
    noindex = "noindex" in flags or "none" in flags
    nofollow = "nofollow" in flags or "none" in flags
    nosnippet = "nosnippet" in flags or "max-snippet:0" in flags
    return {
        "noindex": noindex, "nofollow": nofollow, "nosnippet": nosnippet,
        "noai": "noai" in flags, "noimageai": "noimageai" in flags,
        "summary": f"{'noindex' if noindex else 'index'}, {'nofollow' if nofollow else 'follow'}",
    }


# ---------------------------------------------------------------- schema

def _types(item) -> list[str]:
    t = item.get("@type") if isinstance(item, dict) else None
    if t is None:
        return []
    ts = t if isinstance(t, list) else [t]
    return [str(x).rsplit("/", 1)[-1] for x in ts]


def _walk_jsonld(node, parent: str | None, depth: int, acc: list):
    if isinstance(node, list):
        for n in node:
            _walk_jsonld(n, parent, depth, acc)
        return
    if not isinstance(node, dict):
        return
    if "@graph" in node:
        _walk_jsonld(node["@graph"], parent, depth, acc)
    ts = _types(node)
    me = parent
    if ts:
        props = [k for k in node.keys() if not k.startswith("@")]
        acc.append({"type": ", ".join(ts), "parent": parent, "properties": props, "depth": depth})
        me = ts[0]
    if depth < 4:
        for k, v in node.items():
            if k.startswith("@"):
                continue
            if isinstance(v, (dict, list)):
                _walk_jsonld(v, me, depth + (1 if ts else 0), acc)


def jsonld(doc) -> tuple[list[dict], list[dict], list[str]]:
    """Returns (items, blocks, errors). blocks keep the parsed JSON for display."""
    items, blocks, errors = [], [], []
    if doc is None:
        return items, blocks, errors
    for i, el in enumerate(doc.xpath("//script[@type]"), start=1):
        if "ld+json" not in (el.get("type") or "").lower():
            continue
        txt = (el.text or "").strip()
        if not txt:
            continue
        where = "head" if el.xpath("ancestor::head") else "body"
        n = len(blocks) + 1
        try:
            data = json.loads(txt)
        except json.JSONDecodeError as e:
            errors.append(f"JSON-LD script #{n} in <{where}> is not valid JSON ({e.msg}, line {e.lineno})")
            blocks.append({"n": n, "where": where, "valid": False, "json": txt[:20000]})
            continue
        acc: list[dict] = []
        _walk_jsonld(data, None, 0, acc)
        for a in acc:
            a.update(format="JSON-LD", source=f"<{where}> script #{n}")
        items += acc
        blocks.append({"n": n, "where": where, "valid": True, "types": sorted({a["type"] for a in acc if a["depth"] == 0}),
                       "json": json.dumps(data, indent=2, ensure_ascii=False)[:20000]})
    return items, blocks, errors


def _walk_md(node, parent, depth, fmt, acc):
    if isinstance(node, list):
        for n in node:
            _walk_md(n, parent, depth, fmt, acc)
        return
    if not isinstance(node, dict):
        return
    ts = _types(node)
    me = parent
    if ts:
        props = [k for k in node.keys() if not k.startswith("@")]
        acc.append({"type": ", ".join(ts), "parent": parent, "properties": props, "depth": depth, "format": fmt})
        me = ts[0]
    if depth < 4:
        for k, v in node.items():
            if not k.startswith("@") and isinstance(v, (dict, list)):
                _walk_md(v, me, depth + (1 if ts else 0), fmt, acc)


def microdata_rdfa(html: str | None, url: str) -> tuple[list[dict], list[str]]:
    items, errors = [], []
    if not html:
        return items, errors
    try:
        import extruct
        md = extruct.extract(html, base_url=url, syntaxes=["microdata"], errors="strict")["microdata"]
        for it in md:
            # extruct microdata: {"type": url|[urls], "properties": {...}}
            node = {"@type": it.get("type"), **(it.get("properties") or {})}
            _walk_md(_md_to_ld(node), None, 0, "Microdata", items)
    except Exception as e:
        errors.append(f"Microdata could not be read ({type(e).__name__})")
    try:
        import extruct
        rd = extruct.extract(html, base_url=url, syntaxes=["rdfa"], errors="strict")["rdfa"]
        for it in rd:
            ts = it.get("@type")
            if not ts:
                continue  # untyped RDFa nodes are usually just Open Graph meta tags
            props = [k.rsplit("/", 1)[-1].rsplit("#", 1)[-1] for k in it.keys() if not k.startswith("@")]
            items.append({"type": ", ".join(str(t).rsplit("/", 1)[-1] for t in (ts if isinstance(ts, list) else [ts])),
                          "parent": None, "properties": props, "depth": 0, "format": "RDFa"})
    except Exception as e:
        errors.append(f"RDFa could not be read ({type(e).__name__})")
    for it in items:
        it.setdefault("source", "itemscope" if it["format"] == "Microdata" else "vocab / typeof")
    return items, errors


def _md_to_ld(node):
    if isinstance(node, list):
        return [_md_to_ld(n) for n in node]
    if isinstance(node, dict):
        if "type" in node and "properties" in node and "@type" not in node:
            return {"@type": node["type"], **{k: _md_to_ld(v) for k, v in (node.get("properties") or {}).items()}}
        return {k: _md_to_ld(v) for k, v in node.items()}
    return node


def compare_schema(raw_items: list[dict], ren_items: list[dict] | None) -> list[dict]:
    """Merge raw and rendered items: found = both | raw_only | js_only."""
    def key(i):
        return (i["format"], i["type"], i.get("parent"))
    out: dict = {}
    for i in raw_items:
        k = key(i)
        if k not in out:
            out[k] = {**i, "count": 0, "in_raw": True, "in_rendered": ren_items is None}
        out[k]["count"] += 1
    for i in ren_items or []:
        k = key(i)
        if k in out:
            out[k]["in_rendered"] = True
            if set(i["properties"]) - set(out[k]["properties"]):
                out[k]["js_properties"] = sorted(set(i["properties"]) - set(out[k]["properties"]))
        else:
            out[k] = {**i, "count": 1, "in_raw": False, "in_rendered": True}
    rows = list(out.values())
    for r in rows:
        r["found"] = "both" if r["in_raw"] and r["in_rendered"] else ("raw_only" if r["in_raw"] else "js_only")
    rows.sort(key=lambda r: (r["depth"] > 0, r["format"], not r["in_raw"], r["type"]))
    return rows


# ---------------------------------------------------------------- text diff

_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
_URL = re.compile(r"https?://\S+")


def text_of(md_line: str) -> str:
    s = _LINK.sub(r"\1", md_line)
    s = _URL.sub(" ", s)
    return s


def words(s: str) -> list[str]:
    return re.findall(r"[^\W_]+(?:['’][^\W_]+)*", text_of(s).lower())


def _tokens(md: str) -> tuple[list[str], list[int], list[str]]:
    """Words of a Markdown text, the line index of each word, and the lines themselves."""
    lines = md.splitlines()
    toks, where = [], []
    for n, line in enumerate(lines):
        for w in words(line):
            toks.append(w)
            where.append(n)
    return toks, where, lines


def _occurs(run: list[str], text: str) -> bool:
    return (" " + " ".join(run) + " ") in text


def diff_markdown(raw_md: str, ren_md: str | None) -> dict:
    """Word-level diff of the raw and rendered page text, counted over the whole page.

    Both versions are turned into full-page Markdown and split into words. The two word lists are
    aligned in order (difflib), so only the words that really differ are counted: one changed word in
    a long navigation block no longer counts the whole block. A run of words that is new in the
    rendered page but appears elsewhere in the raw text was moved, not added, and the same goes the
    other way for removed words.
    """
    raw_toks, raw_where, raw_lines = _tokens(raw_md)
    if ren_md is None:
        return {"available": False, "words_raw": len(raw_toks), "words_rendered": None,
                "words_js_only": None, "pct_js_only": None, "blocks": [], "removed": []}
    ren_toks, ren_where, ren_lines = _tokens(ren_md)
    raw_text = " " + " ".join(raw_toks) + " "
    ren_text = " " + " ".join(ren_toks) + " "

    added = [False] * len(ren_toks)
    removed = [False] * len(raw_toks)
    sm = difflib.SequenceMatcher(None, raw_toks, ren_toks, autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            continue
        if j2 > j1 and not _occurs(ren_toks[j1:j2], raw_text):
            for k in range(j1, j2):
                added[k] = True
        if i2 > i1 and not _occurs(raw_toks[i1:i2], ren_text):
            for k in range(i1, i2):
                removed[k] = True

    # Per rendered line: how many of its words are new. A line is shown as added when most of it is.
    line_new = Counter(ren_where[k] for k in range(len(ren_toks)) if added[k])
    line_all = Counter(ren_where)
    blocks, cur = [], []
    for n, line in enumerate(ren_lines):
        if not line.strip():
            if cur:
                blocks.append(cur)
                cur = []
            continue
        total = line_all.get(n, 0)
        new = line_new.get(n, 0)
        cur.append({"text": line, "words": total, "new_words": new, "added": total > 0 and new * 2 > total})
    if cur:
        blocks.append(cur)
    blocks = [{"lines": b, "added": any(l["added"] for l in b) and all(l["added"] or not l["words"] for l in b)}
              for b in blocks]

    # Raw lines that lost words, with only the lost words counted.
    lost = Counter(raw_where[k] for k in range(len(raw_toks)) if removed[k])
    raw_all = Counter(raw_where)
    removed_lines = [{"text": raw_lines[n][:1000], "words": c, "line_words": raw_all[n]}
                     for n, c in sorted(lost.items())]

    js_words = sum(added)
    total = len(ren_toks)
    return {
        "available": True,
        "words_raw": len(raw_toks),
        "words_rendered": total,
        "words_js_only": js_words,
        "words_in_both": total - js_words,
        "pct_js_only": round(100 * js_words / total, 1) if total else 0.0,
        "blocks": blocks,
        "removed": removed_lines[:300],
        "words_removed": sum(removed),
    }


def md_stats(md: str | None) -> dict | None:
    if md is None:
        return None
    return {"words": len(words(md)), "chars": len(md)}
