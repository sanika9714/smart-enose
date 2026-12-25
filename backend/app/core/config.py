from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEV_SECRET = "dev-only-insecure-secret-change-me"


class Settings(BaseSettings):
    """Configuration from environment variables (or a local ``.env`` file)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"  # "production" enforces a real SECRET_KEY
    database_url: str = f"sqlite:///{BACKEND_DIR / 'enose.db'}"
    secret_key: str = DEV_SECRET
    access_token_minutes: int = 60 * 12
    cors_origins: Annotated[list[str], NoDecode] = [
        "http://localhost:5173",  # web dashboard (Vite)
        "http://localhost:8081",  # Expo web dev server
    ]
    # Reverse proxies in front of the API that append to X-Forwarded-For (Render: 1).
    # 0 ignores the header, which clients can forge.
    trusted_proxy_hops: int = 0

    model_path: Path = BACKEND_DIR / "app" / "ml" / "artifacts" / "model.joblib"
    smoothing_window: int = 5  # readings averaged into each verdict
    smoothing_max_age_s: int = 120  # ignore readings older than this when smoothing
    device_offline_after_s: int = 30

    # Self sign-up: "open" (account usable at once), "approval" (an admin must
    # approve it first) or "closed" (admins add users). Unset: open in development,
    # approval in production. New accounts are always viewers.
    signup_mode: Literal["open", "approval", "closed"] | None = None

    # Optional: create this admin at startup if no users exist.
    first_admin_email: str | None = None
    first_admin_password: str | None = None

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            return [o.strip().rstrip("/") for o in v.split(",") if o.strip()]
        return v

    @field_validator("database_url")
    @classmethod
    def _psycopg_driver(cls, v: str) -> str:
        # Hosted Postgres (Render, Neon, Supabase) hands out postgres:// URLs.
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix) :]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def effective_signup_mode(self) -> str:
        return self.signup_mode or ("approval" if self.is_production else "open")


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.is_production and (s.secret_key == DEV_SECRET or len(s.secret_key) < 32):
        raise RuntimeError("Set SECRET_KEY to a random string of at least 32 characters.")
    return s
