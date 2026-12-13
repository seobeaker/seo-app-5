from fastapi.testclient import TestClient

from app import main
from app.history import History


def result(url="https://example.com/a", pct=12.5, state="ok"):
    return {
        "url": url, "final_url": url, "checked_at": "2026-12-13T10:00:00+00:00", "state": state, "elapsed": 4.2,
        "diff": {"pct_js_only": pct, "words_raw": 900, "words_rendered": 1000},
        "robots": {"bots": [{"verdict": "allowed"}, {"verdict": "blocked"}]},
        "raw": {"html": "<html>" + "x" * 50_000 + "</html>"},
    }


def test_add_list_get_update_delete(tmp_path):
    h = History(str(tmp_path / "app.db"))
    a = h.add(result())
    b = h.add(result("https://other.org/b", pct=None, state="timeout"))
    rows = h.list()
    assert [r["id"] for r in rows] == [b, a]  # newest first
    assert rows[1]["bots_blocked"] == 1 and rows[1]["bots_total"] == 2 and rows[1]["pct_js_only"] == 12.5
    assert rows[1]["size_bytes"] < 5_000  # stored compressed
    e = h.get(a)
    assert e["result"]["raw"]["html"].startswith("<html>xxx") and e["url"] == "https://example.com/a"

    assert h.update(a, light="check", title="AI bots can read 88% of this page", pinned=True, label="Client A")
    assert h.list()[0]["id"] == a  # pinned first
    assert h.list(light="check")[0]["title"].startswith("AI bots can read")
    assert [r["id"] for r in h.list(q="client a")] == [a]
    assert [r["id"] for r in h.list(q="other.org")] == [b]
    assert h.list(date_from="2026-12-14") == [] and len(h.list(date_from="2026-12-13", date_to="2026-12-13")) == 2
    assert [r["id"] for r in h.list(pinned=True)] == [a]
    h.update(a, light="purple")  # not a traffic-light colour: ignored
    assert [r["id"] for r in h.list(light="check")] == [a]

    assert h.delete(a) and not h.delete(a)
    assert h.get(a) is None and [r["id"] for r in h.list()] == [b]


def test_api_saves_every_check_and_serves_it_back(monkeypatch, tmp_path):
    async def fake_run(url):
        return result(url)
    monkeypatch.setattr(main, "run_check", fake_run)
    main.history.cache_clear()
    monkeypatch.setattr(main, "get_settings", lambda: type("S", (), {"database_path": str(tmp_path / "h.db"),
                                                                    "semantic_chunks": False, "cors_origins": ""})())
    with TestClient(main.app) as c:
        r = c.post("/api/check", json={"url": "https://example.com/page"}).json()
        hid = r["history_id"]
        assert isinstance(hid, int)
        lst = c.get("/api/history").json()
        assert lst["checks"][0]["id"] == hid and lst["stored_bytes"] > 0
        assert c.patch(f"/api/history/{hid}", json={"light": "good", "title": "All readable"}).json()["ok"]
        got = c.get(f"/api/history/{hid}").json()
        assert got["light"] == "good" and got["result"]["url"] == "https://example.com/page"
        assert c.delete(f"/api/history/{hid}").status_code == 204
        assert c.get(f"/api/history/{hid}").status_code == 404
        assert c.delete(f"/api/history/{hid}").status_code == 404
    main.history.cache_clear()
