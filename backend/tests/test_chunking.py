import zlib

import numpy as np

from app import chunking
from app.analysis import words


def fake_embed(texts):
    """Bag-of-words vectors: enough to tell 'pricing' sentences from 'support' sentences."""
    out = np.zeros((len(texts), 512), dtype="float32")
    for i, t in enumerate(texts):
        for w in words(t):
            out[i, zlib.crc32(w.encode()) % 512] += 1
    return out


def para(topic: str, n: int) -> str:
    return " ".join(f"The {topic} detail number {i} matters to the {topic} reader." for i in range(n))


NAV = "\n".join(f"  * [Menu item {i}](/m{i})" for i in range(40))

PAGE = f"""{NAV}

# Ambulance cover

{para("ambulance", 8)}

## How much does it cost?

Basic ambulance cover costs $9.50 a week for singles in 2026.

## Long section

{para("history", 30)}

{para("history", 30)}

## Tiny

Just a few words here.

## Prices

| Plan | Price |
| --- | --- |
| Basic | $9.50 |
| Plus | $14.00 |
"""


def test_blocks_and_paths():
    blocks = chunking.parse_blocks(PAGE)
    kinds = [b.kind for b in blocks]
    assert kinds[0] == "list" and "table" in kinds
    h = [b for b in blocks if b.kind == "heading"]
    assert h[1].path == ["Ambulance cover", "How much does it cost?"]


def test_structure_splits_long_merges_tiny_keeps_table():
    chunks = chunking.chunk_structure(chunking.parse_blocks(PAGE))
    long_parts = [c for c in chunks if c["path"][-1:] == ["Long section"]]
    assert len(long_parts) == 2  # 2 x 270 words > 300, split at the paragraph break
    assert all(c["words"] <= chunking.STRUCT_MAX_WORDS * 1.2 for c in long_parts)
    tiny = [c for c in chunks if "Just a few words here." in c["text"]]
    assert len(tiny) == 1 and "Tiny" in tiny[0]["also"]  # merged into the section before
    table = [c for c in chunks if "| Basic | $9.50 |" in c["text"]]
    assert len(table) == 1 and "| Plus | $14.00 |" in table[0]["text"]
    # The question and its answer stay together.
    q = [c for c in chunks if "How much does it cost?" in c["text"]][0]
    assert "$9.50 a week" in q["text"]


def test_tokens_windows_and_overlap():
    blocks = chunking.parse_blocks(PAGE)
    chunks = chunking.chunk_tokens(PAGE, blocks)
    assert chunks and all(c["tokens"] <= chunking.TOKEN_SIZE for c in chunks)
    assert chunks[0]["overlap_chars"] == 0 and all(c["overlap_chars"] > 0 for c in chunks[1:])
    # Consecutive windows share the overlap text.
    for a, b in zip(chunks, chunks[1:]):
        assert a["text"].endswith(b["text"][: b["overlap_chars"]])


def test_page_report_and_cross_check():
    r = chunking.chunk_page(PAGE, embed=fake_embed)
    m = r["methods"]
    assert m["structure"]["ok"] and m["tokens"]["ok"] and m["semantic"]["ok"]
    assert r["tokenizer"] in ("o200k_base", "cl100k_base")
    first = m["structure"]["chunks"][0]
    assert any(w["kind"] == "mostly_links" for w in first["warnings"])
    assert any(w["kind"] == "no_heading" for w in first["warnings"])
    for name in ("structure", "tokens", "semantic"):
        s = m[name]["summary"]
        assert s["count"] == len(m[name]["chunks"]) and s["avg_tokens"]
        assert [c["n"] for c in m[name]["chunks"]] == list(range(1, s["count"] + 1))


def test_question_split_is_flagged():
    md = "# FAQ\n\n" + para("filler", 14) + "\n\n## Is ambulance cover included?\n\nYes, emergency ambulance trips are covered in full.\n"
    chunks = [
        {"path": [], "also": [], "text": md.split("Yes,")[0], "words": 0},
        {"path": [], "also": [], "text": "Yes," + md.split("Yes,")[1], "words": 0},
    ]
    blocks = chunking.parse_blocks(md)
    items = chunking.key_items(blocks, chunking.units_of(blocks))
    split = chunking._split_items(chunks, items)
    for c in chunks:
        c["words"] = len(words(c["text"]))
    chunking.add_warnings(chunks, items, split, "tokens")
    assert any(w["kind"] == "question_split" for w in chunks[0]["warnings"])


def test_fact_split_counted_in_cross_check():
    fact = "The excess is $750 per hospital admission for adults."
    md = "# Cover\n\n" + para("filler", 21) + " " + fact + " " + para("filler", 10) + "\n"
    r = chunking.chunk_page(md, embed=fake_embed)
    tok = r["methods"]["tokens"]
    # Whether or not this window size cuts it, the fact is found as a key item.
    assert r["key_items"] >= 1
    if any(w["kind"] == "fact_split" for c in tok["chunks"] for w in c["warnings"]):
        assert tok["summary"]["warnings"]["fact_split"] >= 1


def test_semantic_unavailable_keeps_other_views():
    def broken(_):
        raise RuntimeError("The meaning-based view couldn't load its model.")
    r = chunking.chunk_page(PAGE, embed=broken)
    assert r["methods"]["semantic"]["ok"] is False
    assert "couldn't load" in r["methods"]["semantic"]["error"]
    assert r["methods"]["structure"]["ok"] and r["methods"]["tokens"]["ok"]
    assert all(x["of"] == 2 for x in r["split_everywhere"])


def test_semantic_cuts_on_topic_change():
    md = " ".join(f"Pricing plan {i} costs money each month for pricing buyers." for i in range(12)) + "\n\n" + \
         " ".join(f"Support team {i} answers support tickets for support users." for i in range(12)) + "\n"
    blocks = chunking.parse_blocks(md)
    chunks, _ = chunking.chunk_semantic(chunking.units_of(blocks), fake_embed)
    assert len(chunks) >= 2
    assert "Pricing" in chunks[0]["text"] and "Support" not in chunks[0]["text"]


def test_empty():
    assert chunking.chunk_page("") is None
