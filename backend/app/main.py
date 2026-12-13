"""AI Bot View API: one endpoint that shows a page the way AI crawlers see it."""
from contextlib import asynccontextmanager
from importlib.metadata import PackageNotFoundError, version

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import chunking
from .config import get_settings, load_bots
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
    return await run_check(body.url)
