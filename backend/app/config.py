"""App settings (environment variables or .env) and the AI-bot list (bots.json)."""
import json
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]
BOTS_FILE = Path(__file__).with_name("bots.json")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(ROOT / ".env", ".env"), env_file_encoding="utf-8", extra="ignore")

    # The browser-like User-Agent used for the raw fetch and the render.
    user_agent: str = (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
    raw_timeout_s: float = 20.0
    robots_timeout_s: float = 10.0
    # One render attempt may take this long; a failed attempt is retried once.
    render_timeout_s: float = 30.0
    # After DOM-ready, wait this long for scripts to add content (not "network idle").
    render_settle_s: float = 2.5
    # Largest HTML kept in the response, per version (bigger pages are cut, and flagged).
    max_html_bytes: int = 3_000_000
    # The "By meaning" chunk view runs a small local model (all-MiniLM-L6-v2). False switches it off.
    semantic_chunks: bool = True
    bots_file: str = str(BOTS_FILE)
    # Past checks are saved here (SQLite). Docker maps ./data in the project folder to /data.
    database_path: str = str(ROOT / "data" / "app.db")
    cors_origins: str = "http://localhost:5177"


@lru_cache
def get_settings() -> Settings:
    return Settings()


def load_bots(enabled_only: bool = True) -> list[dict]:
    data = json.loads(Path(get_settings().bots_file).read_text(encoding="utf-8"))
    bots = data.get("bots", [])
    return [b for b in bots if b.get("enabled", True)] if enabled_only else bots
