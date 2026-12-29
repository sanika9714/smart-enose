import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select, text

from app.api import alerts, analytics, auth, devices, ingest, model, readings, sessions, users
from app.core.config import get_settings
from app.core.security import hash_password
from app.db import SessionLocal
from app.ml.predictor import ModelNotAvailable, get_predictor
from app.models import User

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("enose")
API = "/api/v1"


def _bootstrap_admin() -> None:
    s = get_settings()
    if not (s.first_admin_email and s.first_admin_password):
        return
    with SessionLocal() as db:
        if db.scalar(select(func.count(User.id))):
            return
        db.add(
            User(
                email=s.first_admin_email.lower(),
                name="Admin",
                role="admin",
                password_hash=hash_password(s.first_admin_password),
            )
        )
        db.commit()
        log.info("Created first admin %s", s.first_admin_email)


@asynccontextmanager
async def lifespan(_: FastAPI):
    _bootstrap_admin()
    try:
        log.info("Loaded model %s", get_predictor().version)
    except ModelNotAvailable as e:
        log.error("%s", e)
    yield


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(
        title="Smart E-Nose API",
        version="3.0.0",
        lifespan=lifespan,
        docs_url=f"{API}/docs",
        openapi_url=f"{API}/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    for r in (auth, users, devices, ingest, readings, analytics, alerts, sessions, model):
        app.include_router(r.router, prefix=API)

    @app.get(f"{API}/health", tags=["health"])
    def health():
        db_ok = True
        try:
            with SessionLocal() as db:
                db.execute(text("SELECT 1"))
        except Exception:  # noqa: BLE001 - report, don't crash the probe
            db_ok = False
        try:
            model_version = get_predictor().version
        except ModelNotAvailable:
            model_version = None
        return {
            "status": "ok" if db_ok and model_version else "degraded",
            "database": db_ok,
            "model_version": model_version,
        }

    return app


app = create_app()
