"""AI Bot View API: check a page the way AI crawlers see it, and keep past checks."""
import asyncio
from contextlib import asynccontextmanager
from functools import lru_cache
from importlib.metadata import PackageNotFoundError, version

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import chunking
from .config import get_settings, load_bots
from .history import History
from .service import run_check, validate_url


@asynccontextmanager
async def lifespan(_app):
    # Load the tokenizer now and the meaning model in the background, so the first check doesn't wait.
    chunking.encoder()
    if get_settings().semantic_chunks:
        chunking.default_embedder.warm()
    yield


app = FastAPI(title="AI Bot View", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
                   allow_methods=["*"], allow_headers=["*"])


class CheckIn(BaseModel):
    url: str


class HistoryPatch(BaseModel):
    label: str | None = None
    pinned: bool | None = None
    light: str | None = None
    title: str | None = None


@lru_cache
def history() -> History:
    return History(get_settings().database_path)


def _ver(pkg: str) -> str | None:
    try:
        return version(pkg)
    except PackageNotFoundError:
        return None


@app.get("/api/health")
def health():
    s = get_settings()
    return {"ok": True, "crawl4ai": _ver("crawl4ai"), "playwright": _ver("playwright"),
            "render_timeout_s": s.render_timeout_s, "settle_s": s.render_settle_s}


@app.get("/api/bots")
def bots():
    """The full bot list from bots.json, including bots that are switched off."""
    return {"bots": load_bots(enabled_only=False)}


@app.post("/api/check")
async def check(body: CheckIn):
    err = validate_url(body.url)
    if err:
        raise HTTPException(status_code=422, detail=err)
    r = await run_check(body.url)
    # Every check is saved so it can be reopened later without fetching the page again.
    try:
        r["history_id"] = await asyncio.to_thread(history().add, r)
    except Exception as e:  # a full disk or locked file must not lose the result on screen
        r["history_id"] = None
        r["history_error"] = f"This check couldn't be saved to history: {type(e).__name__}"
    return r


@app.get("/api/history")
def history_list(q: str = "", date_from: str = "", date_to: str = "", light: str = "", pinned: bool = False):
    h = history()
    return {"checks": h.list(q.strip(), date_from, date_to, light, pinned),
            "stored_bytes": h.stored_bytes(), "file_bytes": h.file_bytes(), "path": h.path}


@app.get("/api/history/{id_}")
def history_get(id_: int):
    e = history().get(id_)
    if e is None:
        raise HTTPException(status_code=404, detail="That past check doesn't exist any more.")
    return e


@app.patch("/api/history/{id_}")
def history_patch(id_: int, body: HistoryPatch):
    if not history().update(id_, body.label, body.pinned, body.light, body.title):
        raise HTTPException(status_code=404, detail="That past check doesn't exist any more.")
    return {"ok": True}


@app.delete("/api/history/{id_}", status_code=204)
def history_delete(id_: int):
    if not history().delete(id_):
        raise HTTPException(status_code=404, detail="That past check doesn't exist any more.")
    return Response(status_code=204)
