# Smart E-Nose API image.
#   docker build -t enose-backend backend/
#   docker run -p 8000:8000 -e SECRET_KEY=... -e DATABASE_URL=postgresql://... enose-backend
# On start it applies database migrations, then serves the API on $PORT (default 8000).

# ---- build: install pinned dependencies into a virtualenv ----
FROM python:3.13-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install -r requirements.txt

# ---- runtime ----
FROM python:3.13-slim
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ENVIRONMENT=production \
    # Used only if DATABASE_URL is not set (single-container demo).
    DATABASE_URL=sqlite:////app/data/enose.db \
    # The model scores one reading at a time; OpenMP thread start-up costs far more
    # than it saves (about 1.2 s vs 0.05 s per ingest in testing).
    OMP_NUM_THREADS=1 \
    # Have Postgres return timestamps in UTC whatever the server's time zone is.
    PGTZ=UTC \
    PORT=8000

RUN groupadd --system app && useradd --system --gid app --home-dir /app --no-create-home app
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY alembic.ini pyproject.toml ./
COPY alembic ./alembic
COPY app ./app
COPY training ./training
COPY scripts ./scripts
RUN mkdir -p /app/data && chown app:app /app/data
USER app

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '8000') + '/api/v1/health', timeout=4)"

# --proxy-headers: trust X-Forwarded-Proto/For from the platform's load balancer
# (Render, Fly, a reverse proxy). Only expose this port behind such a proxy.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\""]
