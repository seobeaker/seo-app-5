"""Example chunking of the bot's Markdown, three ways, with warnings and a cross-check.

This is an illustration of how retrieval (RAG) systems cut a page into pieces. Real AI
systems chunk differently, and none of them publish exactly how.

- structure: split at H1 to H3, split long sections at paragraph breaks, merge tiny pieces.
- tokens:    fixed windows of tokens with a small overlap, blind to headings and sentences.
- semantic:  embed each sentence locally and cut where the topic changes.
"""
from __future__ import annotations

import os
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from .analysis import text_of, words

# Defaults (fixed in v1; the UI shows them).
STRUCT_MAX_WORDS = 300
STRUCT_MIN_WORDS = 40
TOKEN_SIZE = 256
TOKEN_OVERLAP = 26  # about 10%
SEM_MIN_WORDS = 40
SEM_MAX_WORDS = 300
SEM_PERCENTILE = 90  # cut where the drop in similarity is in the top 10% for the page
SEM_MAX_UNITS = 1500
UNIT_MAX_WORDS = 150  # all-MiniLM-L6-v2 reads at most 256 word pieces; keep each sentence well under
TOO_LONG_TOKENS = 512
MAX_MD_CHARS = 400_000

SEMANTIC_MODEL = "sentence-transformers/all-MiniLM-L6-v2"

_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_LIST = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+")
_TABLE = re.compile(r"^\s*\|")
_FENCE = re.compile(r"^\s*(```|~~~)")
_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
_SENT_SPLIT = re.compile(r"(?<=[.!?])[\"'”’)]?\s+(?=[\"'“‘(]?[A-Z0-9$€£])")
_FACT = re.compile(r"\d|[$€£¥%]|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b", re.I)
_QUESTION = re.compile(
    r"\?\s*$|^(?:how|what|why|when|where|who|which|can|could|does|do|did|is|are|should|will|would)\b", re.I)


# ---------------------------------------------------------------- tokenizer

_enc = None
_enc_name = None
_enc_lock = threading.Lock()


def _litellm_tiktoken_cache() -> str | None:
    """Crawl4AI installs litellm, which ships tiktoken's vocab files, so no download is needed."""
    try:
        import litellm.litellm_core_utils.tokenizers as t  # noqa: PLC0415
        return str(Path(t.__file__).parent)
    except Exception:
        return None


def encoder():
    """o200k_base (the GPT-4o tokenizer), or cl100k_base, or None if neither is available."""
    global _enc, _enc_name
    with _enc_lock:
        if _enc is not None:
            return _enc
        try:
            import tiktoken  # noqa: PLC0415
        except Exception:
            return None
        if not os.environ.get("TIKTOKEN_CACHE_DIR"):
            cache = _litellm_tiktoken_cache()
            if cache:
                os.environ["TIKTOKEN_CACHE_DIR"] = cache
        for name in ("o200k_base", "cl100k_base"):
            try:
                _enc = tiktoken.get_encoding(name)
                _enc_name = name
                return _enc
            except Exception:
                continue
        return None


def count_tokens(s: str) -> int | None:
    enc = encoder()
    if enc is None:
        return None
    return len(enc.encode(s, disallowed_special=()))


# ---------------------------------------------------------------- embeddings

class Embedder:
    """Loads all-MiniLM-L6-v2 (ONNX, through fastembed) once, on first use."""

    def __init__(self):
        self._model = None
        self._error: str | None = None
        self._failed_at = 0.0
        self._lock = threading.Lock()

    def load(self):
        with self._lock:
            if self._model is not None:
                return self._model
            if self._error and time.time() - self._failed_at < 300:
                raise RuntimeError(self._error)
            try:
                from fastembed import TextEmbedding  # noqa: PLC0415
            except Exception:
                self._error = "The meaning-based view needs the fastembed package, which isn't installed."
                self._failed_at = time.time()
                raise RuntimeError(self._error)
            try:
                cache = os.environ.get("FASTEMBED_CACHE_PATH") or str(Path.home() / ".cache" / "ai-bot-view-models")
                self._model = TextEmbedding(SEMANTIC_MODEL, cache_dir=cache)
                self._error = None
                return self._model
            except Exception as e:
                self._error = ("The meaning-based view couldn't load its model (all-MiniLM-L6-v2, about 90 MB). "
                               "It downloads once from huggingface.co, so check the internet connection. "
                               f"({type(e).__name__})")
                self._failed_at = time.time()
                raise RuntimeError(self._error) from e

    def warm(self):
        """Start loading in the background, so the first check doesn't wait for it."""
        def run():
            try:
                self.load()
            except Exception:
                pass
        threading.Thread(target=run, daemon=True).start()

    def __call__(self, texts: list[str]):
        import numpy as np  # noqa: PLC0415
        model = self.load()
        return np.array(list(model.embed(texts, batch_size=64)), dtype="float32")


default_embedder = Embedder()


# ---------------------------------------------------------------- parsing

@dataclass
class Block:
    kind: str  # heading | para | list | table | code
    text: str
    level: int = 0
    start: int = 0  # character offset in the Markdown
    path: list[str] = field(default_factory=list)  # H1-H3 headings this block sits under (incl. itself)

    @property
    def words(self) -> int:
        return len(words(self.text))


def heading_text(s: str) -> str:
    m = _HEADING.match(s.strip())
    if m:
        s = m.group(2)
    return re.sub(r"\s+", " ", text_of(s).replace("*", "").replace("_", " ")).strip()


def parse_blocks(md: str) -> list[Block]:
    blocks: list[Block] = []
    cur: list[str] = []
    cur_kind = None
    cur_start = 0
    in_fence = False
    pos = 0

    def flush():
        nonlocal cur, cur_kind
        if cur and any(x.strip() for x in cur):
            blocks.append(Block(cur_kind or "para", "\n".join(cur).strip("\n"), start=cur_start))
        cur, cur_kind = [], None

    for line in md.splitlines(keepends=True):
        raw = line.rstrip("\r\n")
        here = pos
        pos += len(line)
        if in_fence:
            cur.append(raw)
            if _FENCE.match(raw):
                in_fence = False
                flush()
            continue
        if _FENCE.match(raw):
            flush()
            cur, cur_kind, cur_start, in_fence = [raw], "code", here, True
            continue
        if not raw.strip():
            flush()
            continue
        m = _HEADING.match(raw)
        if m:
            flush()
            blocks.append(Block("heading", raw.strip(), level=len(m.group(1)), start=here))
            continue
        kind = "table" if _TABLE.match(raw) else "list" if _LIST.match(raw) else None
        if kind is None and cur_kind == "list" and raw.startswith((" ", "\t")):
            kind = "list"  # continuation of a list item
        kind = kind or "para"
        if cur and kind != cur_kind:
            flush()
        if not cur:
            cur_start = here
        cur_kind = kind
        cur.append(raw)
    flush()

    stack: list[tuple[int, str]] = []
    for b in blocks:
        if b.kind == "heading" and b.level <= 3:
            while stack and stack[-1][0] >= b.level:
                stack.pop()
            stack.append((b.level, heading_text(b.text)))
        b.path = [t for _, t in stack]
    return blocks


def _split_sentences(s: str) -> list[str]:
    return [p for p in _SENT_SPLIT.split(s) if p.strip()]


def _split_words(s: str, size: int) -> list[str]:
    toks = s.split()
    return [" ".join(toks[i:i + size]) for i in range(0, len(toks), size)]


@dataclass
class Unit:
    """A sentence-sized piece: one sentence, one list item, one table row, or one heading."""
    text: str
    block: int
    path: list[str]
    is_heading: bool = False

    @property
    def words(self) -> int:
        return len(words(self.text))


def units_of(blocks: list[Block]) -> list[Unit]:
    out: list[Unit] = []
    for i, b in enumerate(blocks):
        if b.kind == "heading":
            out.append(Unit(b.text, i, b.path, True))
            continue
        if b.kind in ("list", "table", "code"):
            parts = [ln for ln in b.text.splitlines() if ln.strip() and not re.match(r"^\s*\|?\s*:?-{2,}", ln)]
        else:
            parts = _split_sentences(re.sub(r"\s*\n\s*", " ", b.text))
        for p in parts:
            if len(words(p)) > UNIT_MAX_WORDS:
                out.extend(Unit(q, i, b.path) for q in _split_words(p, UNIT_MAX_WORDS))
            else:
                out.append(Unit(p, i, b.path))
    return out


def _join_units(units: list[Unit]) -> str:
    s = ""
    for k, u in enumerate(units):
        if k == 0:
            s = u.text
        elif u.block == units[k - 1].block:
            kind_sep = "\n" if (_LIST.match(u.text) or _TABLE.match(u.text)) else " "
            s += kind_sep + u.text
        else:
            s += "\n\n" + u.text
    return s


# ---------------------------------------------------------------- methods

def chunk_structure(blocks: list[Block]) -> list[dict]:
    # 1. Sections start at each H1-H3.
    sections: list[list[Block]] = []
    for b in blocks:
        if (b.kind == "heading" and b.level <= 3) or not sections:
            sections.append([b])
        else:
            sections[-1].append(b)

    # 2. Long sections split at block (paragraph) breaks; a heading never ends a piece.
    pieces: list[dict] = []
    for sec in sections:
        path = sec[0].path
        expanded: list[Block] = []
        for b in sec:
            if b.words <= STRUCT_MAX_WORDS or (b.kind in ("list", "table") and b.words <= 2 * STRUCT_MAX_WORDS):
                expanded.append(b)
                continue
            # Too big even on its own: lists and tables by line, paragraphs by sentence.
            if b.kind in ("list", "table", "code"):
                parts = b.text.splitlines()
                sep = "\n"
            else:
                parts = _split_sentences(re.sub(r"\s*\n\s*", " ", b.text))
                sep = " "
            buf: list[str] = []
            for p in parts:
                if buf and len(words(sep.join(buf + [p]))) > STRUCT_MAX_WORDS:
                    expanded.append(Block(b.kind, sep.join(buf), path=b.path))
                    buf = []
                buf.append(p)
            if buf:
                expanded.append(Block(b.kind, sep.join(buf), path=b.path))
        cur: list[Block] = []
        cur_w = 0
        for b in expanded:
            has_body = any(x.kind != "heading" for x in cur)
            if cur and has_body and cur_w + b.words > STRUCT_MAX_WORDS:
                pieces.append({"path": path, "blocks": cur})
                cur, cur_w = [], 0
            cur.append(b)
            cur_w += b.words
        if cur:
            pieces.append({"path": path, "blocks": cur})

    for p in pieces:
        p["text"] = "\n\n".join(b.text for b in p["blocks"])
        p["words"] = len(words(p["text"]))
        p["also"] = []

    # 3. Tiny pieces join a neighbour: the one before (the section it belongs to), but a lone heading,
    #    or a piece with nothing before it, joins the one after.
    limit = int(STRUCT_MAX_WORDS * 1.2)
    out: list[dict] = []
    i = 0
    while i < len(pieces):
        p = pieces[i]
        heading_only = not re.sub(r"^#{1,6}\s.*$", "", p["text"], flags=re.M).strip()
        prev_fits = bool(out) and out[-1]["words"] + p["words"] <= limit
        if (p["words"] < STRUCT_MIN_WORDS and i + 1 < len(pieces) and (heading_only or not prev_fits)
                and p["words"] + pieces[i + 1]["words"] <= limit):
            nxt = pieces[i + 1]
            label = (nxt["path"][-1:] or [""])[0]
            pieces[i + 1] = {"path": p["path"], "text": p["text"] + "\n\n" + nxt["text"],
                             "words": p["words"] + nxt["words"],
                             "also": p["also"] + ([label] if label and nxt["path"] != p["path"] else []) + nxt["also"]}
            i += 1
            continue
        if p["words"] < STRUCT_MIN_WORDS and out and out[-1]["words"] + p["words"] <= limit:
            prev = out[-1]
            label = (p["path"][-1:] or [""])[0]
            prev["text"] += "\n\n" + p["text"]
            prev["words"] += p["words"]
            if label and p["path"] != prev["path"] and label not in prev["also"]:
                prev["also"].append(label)
            prev["also"] += p["also"]
            i += 1
            continue
        out.append(p)
        i += 1
    return [{"path": p["path"], "also": p["also"], "text": p["text"], "words": p["words"]} for p in out]


def _path_at(blocks: list[Block], offset: int) -> list[str]:
    path: list[str] = []
    for b in blocks:
        if b.start > offset:
            break
        path = b.path
    return path


def chunk_tokens(md: str, blocks: list[Block]) -> list[dict] | None:
    enc = encoder()
    if enc is None:
        return None
    toks = enc.encode(md, disallowed_special=())
    if not toks:
        return []
    _, offsets = enc.decode_with_offsets(toks)
    step = TOKEN_SIZE - TOKEN_OVERLAP
    out = []
    start = 0
    while True:
        end = min(start + TOKEN_SIZE, len(toks))
        a = offsets[start]
        b = offsets[end] if end < len(toks) else len(md)
        text = md[a:b]
        ov = 0
        if out:
            prev_end = out[-1]["_end_tok"]
            ov_end = offsets[prev_end] if prev_end < len(toks) else len(md)
            ov = max(0, ov_end - a)
        out.append({"path": _path_at(blocks, a), "path_is_nearest": True, "also": [], "text": text,
                    "words": len(words(text)), "tokens": end - start, "overlap_chars": ov, "_end_tok": end})
        if end >= len(toks):
            break
        start += step
    for c in out:
        c.pop("_end_tok")
    return out


def _percentile(vals: list[float], q: float) -> float:
    s = sorted(vals)
    if not s:
        return 1.0
    k = (len(s) - 1) * q / 100
    f = int(k)
    c = min(f + 1, len(s) - 1)
    return s[f] + (s[c] - s[f]) * (k - f)


def chunk_semantic(units: list[Unit], embed) -> tuple[list[dict], dict]:
    """Cut where the next sentence's meaning moves away from the current one."""
    import numpy as np  # noqa: PLC0415
    info = {"truncated": False}
    if len(units) > SEM_MAX_UNITS:
        units = units[:SEM_MAX_UNITS]
        info["truncated"] = True
    if not units:
        return [], info
    vecs = embed([heading_text(u.text) if u.is_heading else text_of(u.text) for u in units])
    vecs = vecs / np.maximum(np.linalg.norm(vecs, axis=1, keepdims=True), 1e-9)
    sims = [float(np.dot(vecs[i], vecs[i + 1])) for i in range(len(units) - 1)]
    dists = [1 - x for x in sims]
    thr = _percentile(dists, SEM_PERCENTILE)
    info["threshold"] = round(1 - thr, 3)

    groups: list[list[Unit]] = []
    cur: list[Unit] = [units[0]]
    cur_w = units[0].words
    for i in range(1, len(units)):
        u = units[i]
        d = dists[i - 1]
        only_headings = all(x.is_heading for x in cur)
        cut = (d >= thr and cur_w >= SEM_MIN_WORDS and not only_headings) or (
            cur_w + u.words > SEM_MAX_WORDS and not only_headings)
        if cut:
            groups.append(cur)
            cur, cur_w = [], 0
        cur.append(u)
        cur_w += u.words
    if cur:
        groups.append(cur)

    out = []
    for g in groups:
        text = _join_units(g)
        out.append({"path": g[0].path, "path_is_nearest": not g[0].is_heading, "also": [], "text": text,
                    "words": len(words(text))})
    return out, info


# ---------------------------------------------------------------- checks

def _wstr(s: str) -> str:
    return " " + " ".join(words(s)) + " "


def key_items(blocks: list[Block], units: list[Unit]) -> list[dict]:
    """Facts (sentences with numbers, prices, dates) and question headings with the start of their answer."""
    items: list[dict] = []
    seen = set()
    for u in units:
        if u.is_heading:
            continue
        w = words(u.text)
        if 4 <= len(w) <= 60 and _FACT.search(text_of(u.text)):
            key = " ".join(w)
            if key not in seen:
                seen.add(key)
                items.append({"kind": "fact", "text": text_of(u.text).strip(), "words": w})
    for i, b in enumerate(blocks):
        if b.kind != "heading":
            continue
        q = heading_text(b.text)
        if not _QUESTION.search(q):
            continue
        nxt = next((x for x in blocks[i + 1:] if x.kind != "heading" or x.level <= b.level), None)
        if nxt is None or nxt.kind == "heading":
            continue
        first = _split_sentences(re.sub(r"\s*\n\s*", " ", nxt.text))[:1]
        if not first:
            continue
        ans = words(first[0])[:40]
        if len(ans) < 3:
            continue
        items.append({"kind": "answer", "text": q, "answer": text_of(first[0]).strip(),
                      "words": words(b.text) + ans})
    return items


def _split_items(chunks: list[dict], items: list[dict]) -> list[int]:
    """Indexes of items no single chunk holds whole."""
    cw = [_wstr(c["text"]) for c in chunks]
    out = []
    for n, it in enumerate(items):
        needle = " " + " ".join(it["words"]) + " "
        if not any(needle in t for t in cw):
            out.append(n)
    return out


def _owner(chunks_w: list[str], it: dict) -> int | None:
    """The chunk where a split item starts (holds its first few words)."""
    head = " " + " ".join(it["words"][: min(4, len(it["words"]))]) + " "
    for i, t in enumerate(chunks_w):
        if head in t:
            return i
    return None


def _short(s: str, n: int = 90) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def add_warnings(chunks: list[dict], items: list[dict], split: list[int], method: str) -> dict:
    enc_ok = encoder() is not None
    for c in chunks:
        if "tokens" not in c:
            c["tokens"] = count_tokens(c["text"]) if enc_ok else None
        c["warnings"] = []
        w = c["words"]
        link_w = sum(len(words(m.group(1))) for m in _LINK.finditer(c["text"]))
        if c["tokens"] and c["tokens"] > TOO_LONG_TOKENS:
            c["warnings"].append({"kind": "too_long", "text": f"Long: {c['tokens']} tokens. Big chunks blur what the piece is about."})
        if w < STRUCT_MIN_WORDS and method != "tokens":
            c["warnings"].append({"kind": "too_short", "text": f"Short: {w} words. Too little to answer anything on its own."})
        if w >= 5 and link_w / max(w, 1) > 0.6:
            c["warnings"].append({"kind": "mostly_links", "text": "Mostly links (menu, footer or related links)."})
        if not any(_HEADING.match(ln) for ln in c["text"].splitlines()):
            c["warnings"].append({"kind": "no_heading", "text": "No heading inside, so the piece doesn't say what it's about."})

    cw = [_wstr(c["text"]) for c in chunks]
    for n in split:
        it = items[n]
        i = _owner(cw, it)
        if i is None:
            continue
        if it["kind"] == "answer":
            chunks[i]["warnings"].append({"kind": "question_split",
                                          "text": f"Asks “{_short(it['text'], 70)}” but the answer starts in the next chunk."})
        else:
            chunks[i]["warnings"].append({"kind": "fact_split",
                                          "text": f"Cuts a fact in two: “{_short(it['text'])}”"})
    counts: dict[str, int] = {}
    for c in chunks:
        for x in c["warnings"]:
            counts[x["kind"]] = counts.get(x["kind"], 0) + 1
    words_list = [c["words"] for c in chunks]
    return {
        "count": len(chunks),
        "warnings": counts,
        "chunks_with_warnings": sum(1 for c in chunks if c["warnings"]),
        "avg_words": round(sum(words_list) / len(words_list)) if words_list else 0,
        "avg_tokens": (round(sum(c["tokens"] for c in chunks) / len(chunks))
                       if chunks and all(c["tokens"] is not None for c in chunks) else None),
    }


# ---------------------------------------------------------------- entry point

LABELS = {"structure": "By headings", "tokens": "By tokens", "semantic": "By meaning"}


def chunk_page(md: str | None, embed=None) -> dict | None:
    """All three views of the bot's Markdown, their warnings, and what gets split in more than one."""
    if not md or not md.strip():
        return None
    truncated = len(md) > MAX_MD_CHARS
    md = md[:MAX_MD_CHARS]
    blocks = parse_blocks(md)
    units = units_of(blocks)
    items = key_items(blocks, units)
    enc = encoder()
    methods: dict[str, dict] = {}

    def done(name: str, chunks: list[dict] | None, settings: dict, error: str | None = None, **extra):
        if chunks is None:
            methods[name] = {"ok": False, "label": LABELS[name], "settings": settings, "error": error,
                             "chunks": [], "summary": None, **extra}
            return None
        split = _split_items(chunks, items)
        summary = add_warnings(chunks, items, split, name)
        for n, c in enumerate(chunks, 1):
            c["n"] = n
        methods[name] = {"ok": True, "label": LABELS[name], "settings": settings, "error": None,
                         "chunks": chunks, "summary": summary, **extra}
        return set(split)

    splits: dict[str, set[int]] = {}
    s = done("structure", chunk_structure(blocks),
             {"max_words": STRUCT_MAX_WORDS, "min_words": STRUCT_MIN_WORDS, "split_at": "H1 to H3"})
    splits["structure"] = s

    tok = chunk_tokens(md, blocks)
    s = done("tokens", tok, {"size": TOKEN_SIZE, "overlap": TOKEN_OVERLAP, "tokenizer": _enc_name},
             error=None if tok is not None else "The token counter (tiktoken) isn't available.")
    if s is not None:
        splits["tokens"] = s

    sem_settings = {"model": SEMANTIC_MODEL, "min_words": SEM_MIN_WORDS, "max_words": SEM_MAX_WORDS,
                    "percentile": SEM_PERCENTILE}
    try:
        if embed is None:
            from .config import get_settings  # noqa: PLC0415
            if not get_settings().semantic_chunks:
                raise RuntimeError("The meaning-based view is switched off (SEMANTIC_CHUNKS=false in .env).")
        sem, info = chunk_semantic(units, embed or default_embedder)
        sem_settings.update(info)
        s = done("semantic", sem, sem_settings)
        splits["semantic"] = s
    except Exception as e:
        msg = str(e) if isinstance(e, RuntimeError) else f"The meaning-based view failed: {type(e).__name__}"
        done("semantic", None, sem_settings, error=msg)

    ran = [m for m in ("structure", "tokens", "semantic") if m in splits]
    cross = []
    for n, it in enumerate(items):
        where = [m for m in ran if n in splits[m]]
        if len(where) >= 2:
            cross.append({"kind": it["kind"], "text": it["text"], "answer": it.get("answer"),
                          "split_in": where, "of": len(ran)})
    cross.sort(key=lambda x: (-len(x["split_in"]), x["kind"] != "answer"))

    return {
        "source": "raw",
        "truncated": truncated,
        "tokenizer": _enc_name if enc is not None else None,
        "key_items": len(items),
        "methods": methods,
        "split_everywhere": cross[:30],
        "split_everywhere_total": len(cross),
    }
