"""Past checks, kept on this computer in SQLite, so any check can be reopened without fetching the page again.

Each entry keeps the whole result (gzip-compressed JSON) plus a few columns for the list.
"""
from __future__ import annotations

import gzip
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    final_url TEXT,
    label TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    state TEXT,
    elapsed REAL,
    pct_js_only REAL,
    words_raw INTEGER,
    words_rendered INTEGER,
    bots_blocked INTEGER,
    bots_total INTEGER,
    light TEXT,
    title TEXT,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    result BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS checks_created ON checks(created_at);
"""

LIST_COLS = ("id, url, final_url, label, pinned, created_at, opened_at, state, elapsed, pct_js_only, words_raw, "
             "words_rendered, bots_blocked, bots_total, light, title, size_bytes")
LIGHTS = ("good", "check", "problem")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class History:
    def __init__(self, path: str):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA auto_vacuum = FULL")  # deleting entries gives the space back (new files only)
        if path != ":memory:":
            self._conn.execute("PRAGMA journal_mode = WAL")
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def _row(self, r: sqlite3.Row) -> dict:
        d = dict(r)
        d["pinned"] = bool(d["pinned"])
        return d

    def add(self, result: dict) -> int:
        blob = gzip.compress(json.dumps(result, separators=(",", ":")).encode("utf-8"), compresslevel=6)
        bots = (result.get("robots") or {}).get("bots") or []
        diff = result.get("diff") or {}
        now = _now()
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO checks (url, final_url, created_at, opened_at, state, elapsed, pct_js_only, words_raw, "
                "words_rendered, bots_blocked, bots_total, size_bytes, result) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (result.get("url") or "", result.get("final_url"), result.get("checked_at") or now, now,
                 result.get("state"), result.get("elapsed"), diff.get("pct_js_only"), diff.get("words_raw"),
                 diff.get("words_rendered"), sum(1 for b in bots if b.get("verdict") == "blocked"), len(bots),
                 len(blob), blob))
            self._conn.commit()
            return int(cur.lastrowid)

    def list(self, q: str = "", date_from: str = "", date_to: str = "", light: str = "", pinned: bool = False) -> list[dict]:
        where, params = [], []
        if q:
            where.append("(url LIKE ? OR final_url LIKE ? OR label LIKE ?)")
            params += [f"%{q}%"] * 3
        if date_from:
            where.append("substr(created_at, 1, 10) >= ?")
            params.append(date_from)
        if date_to:
            where.append("substr(created_at, 1, 10) <= ?")
            params.append(date_to)
        if light in LIGHTS:
            where.append("light = ?")
            params.append(light)
        if pinned:
            where.append("pinned = 1")
        sql = f"SELECT {LIST_COLS} FROM checks"
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY pinned DESC, created_at DESC, id DESC"
        with self._lock:
            return [self._row(r) for r in self._conn.execute(sql, params).fetchall()]

    def get(self, id_: int) -> dict | None:
        with self._lock:
            r = self._conn.execute(f"SELECT {LIST_COLS}, result FROM checks WHERE id = ?", (id_,)).fetchone()
            if r is None:
                return None
            self._conn.execute("UPDATE checks SET opened_at = ? WHERE id = ?", (_now(), id_))
            self._conn.commit()
        d = self._row(r)
        d["result"] = json.loads(gzip.decompress(d.pop("result")).decode("utf-8"))
        return d

    def update(self, id_: int, label: str | None = None, pinned: bool | None = None,
               light: str | None = None, title: str | None = None) -> bool:
        sets, params = [], []
        if label is not None:
            sets.append("label = ?")
            params.append(label.strip()[:120])
        if pinned is not None:
            sets.append("pinned = ?")
            params.append(1 if pinned else 0)
        if light is not None and light in LIGHTS:
            sets.append("light = ?")
            params.append(light)
        if title is not None:
            sets.append("title = ?")
            params.append(title.strip()[:200])
        if not sets:
            return self.exists(id_)
        with self._lock:
            cur = self._conn.execute(f"UPDATE checks SET {', '.join(sets)} WHERE id = ?", (*params, id_))
            self._conn.commit()
            return cur.rowcount > 0

    def exists(self, id_: int) -> bool:
        with self._lock:
            return self._conn.execute("SELECT 1 FROM checks WHERE id = ?", (id_,)).fetchone() is not None

    def delete(self, id_: int) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM checks WHERE id = ?", (id_,))
            self._conn.commit()
            return cur.rowcount > 0

    def stored_bytes(self) -> int:
        with self._lock:
            r = self._conn.execute("SELECT COALESCE(SUM(size_bytes), 0) FROM checks").fetchone()
        return int(r[0])

    def file_bytes(self) -> int:
        if self.path == ":memory:":
            return 0
        p = Path(self.path)
        return sum(f.stat().st_size for f in (p, p.with_name(p.name + "-wal")) if f.exists())
