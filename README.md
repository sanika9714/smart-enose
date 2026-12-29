# Smart E-Nose

An electronic nose that tells whether citrus fruit (orange, lemon, sweet lime) is
**Fresh**, **Medium** or **Spoiled**, and estimates how many days it has left.

An ESP32 reads two metal-oxide gas sensors (MQ-135, MQ-4), a DHT11 and a gas
threshold trigger inside a fruit chamber, and posts raw readings to a FastAPI
backend. The backend turns them into compensated sensor-resistance features,
runs a calibrated gradient-boosting model, smooths verdicts over recent
readings, stores everything in PostgreSQL, and raises alerts. A login-protected
React dashboard shows live verdicts, history, analytics, alerts, devices and the
model card, and lets you record **labelled** sessions to retrain the model on
real fruit.

> **Status of the model:** it is trained on a physics-informed **simulator**
> because no labelled real-fruit data exists yet. Its metrics describe simulated
> fruit only. See [How the ML works](#how-the-ml-works) and [docs/ml.md](docs/ml.md).

The `frontend/` (web dashboard), `packages/shared/`, `mobile/` and `firmware/`
folders were built in parallel with the backend; see
[frontend/README.md](frontend/README.md) and [firmware/README.md](firmware/README.md)
for their own details.

---

## Contents

1. [Architecture](#architecture)
2. [Repository structure](#repository-structure)
3. [Tech stack](#tech-stack)
4. [Quick start](#quick-start)
5. [Configuration](#configuration)
6. [How the ML works](#how-the-ml-works)
7. [Data collection → retraining](#data-collection--retraining)
8. [Deployment](#deployment)
9. [Security](#security)
10. [API overview](#api-overview)
11. [Contributing](#contributing)

---

## Architecture

```mermaid
flowchart LR
    subgraph Device["ESP32 E-Nose (firmware/)"]
        S["MQ-135 · MQ-4<br/>DHT11 · gas D0"] --> E["ESP32<br/>baseline + offline queue"]
        E --> L["LCD 16x2 · buzzer"]
    end
    subgraph Backend["Backend (backend/)"]
        A["FastAPI /api/v1"] --> M["ML model<br/>features.py + model.joblib"]
        A --> P[("PostgreSQL")]
    end
    W["Web dashboard<br/>(frontend/)"] -- "JWT · REST" --> A
    MB["Mobile app<br/>(mobile/)"] -- "JWT · REST" --> A
    E -- "POST /ingest · /ingest/batch<br/>X-Device-Key" --> A
    A -- "verdict" --> E
    F["scripts/fake_device.py"] -. "no hardware? simulate it" .-> A
```

```
 ┌──────────── fruit chamber ────────────┐
 │ MQ-135  MQ-4  DHT11  D0 trigger        │
 └───────────────┬───────────────────────┘
                 │ raw 12-bit ADC + baselines + temp/RH
         ┌───────▼────────┐  POST /api/v1/ingest (every 10 s)
         │     ESP32      │  POST /api/v1/ingest/batch (after an outage)
         │ LCD · buzzer   │───────────────────────────────┐
         │ RAM queue      │◄──── {freshness, confidence,  │
         └────────────────┘       shelf_life_days, alert} │
                                                          ▼
 ┌──────────────────┐   JWT    ┌────────────────────────────────────┐
 │  React dashboard │◄────────►│ FastAPI  ─ features ─ model.joblib  │
 │  (+ mobile app)  │   REST   │    │  smoothing · alerts · export   │
 └──────────────────┘          │    ▼                                │
                               │ PostgreSQL (users, devices,         │
                               │ readings, predictions, alerts,      │
                               │ collection_sessions)                │
                               └────────────────────────────────────┘
```

Details, the database ERD and the ingest request lifecycle are in
[docs/architecture.md](docs/architecture.md).

## Repository structure

```
smart-enose/
├── backend/                      FastAPI API, ML, database (Python 3.13)
│   ├── app/
│   │   ├── main.py               app factory, CORS, routers, /health, first-admin bootstrap
│   │   ├── cli.py                python -m app.cli create-admin | seed-demo
│   │   ├── models.py             SQLAlchemy tables (users, devices, readings, predictions, alerts, collection_sessions)
│   │   ├── schemas.py            Pydantic request/response bodies
│   │   ├── db.py                 engine, sessions, UTC datetime type
│   │   ├── core/                 config.py (env settings), security.py (bcrypt, JWT, device keys)
│   │   ├── api/                  routers: auth, users, devices, ingest, readings, analytics,
│   │   │                         alerts, sessions (data collection), model; deps.py (auth)
│   │   ├── services/             inference.py (trend lookup, smoothing), alerts.py
│   │   └── ml/                   features.py, predictor.py, artifacts/model.joblib + model_card.json
│   ├── training/                 simulate.py (physics simulator), train.py (train + evaluate)
│   ├── alembic/                  database migrations (alembic.ini at backend/)
│   ├── scripts/fake_device.py    device emulator (no hardware needed)
│   ├── tests/                    pytest suite (SQLite by default, Postgres via TEST_DATABASE_URL)
│   ├── pyproject.toml            dependencies + ruff/pytest config
│   ├── requirements.txt          pinned runtime lock (uv pip compile)
│   ├── requirements-dev.txt      pinned lock incl. pytest, ruff
│   ├── Dockerfile · .dockerignore · .env.example
├── frontend/                     web dashboard: React 19 + TypeScript + Vite (UI work)
│   └── src/
│       ├── pages/                Landing (public), Login, Overview, Live, Analytics, Alerts,
│       │                         Devices, Collection, Model, Users, Settings
│       ├── components/           Shell (sidebar layout), charts, DeviceCard, ui primitives
│       └── lib/                  api.ts, auth.tsx, theme.tsx
├── packages/
│   └── shared/                   @enose/shared: typed API client, types, formatting, design tokens (UI work)
├── mobile/                       Expo (React Native) mobile app, uses @enose/shared (UI work; in progress)
├── firmware/                     ESP32 PlatformIO project (Arduino)
│   ├── platformio.ini            pinned platform + libraries
│   ├── include/                  headers; config.example.h → copy to config.h (git-ignored)
│   └── src/                      main.cpp, sensors, calibrator, reading queue, api client, display, ui …
├── docs/
│   ├── architecture.md           components, data flow, ERD, ingest lifecycle
│   ├── ml.md                     simulator, features, evaluation, metrics, retraining, limits
│   ├── deployment.md             Render step by step, env vars, keys, backups
│   └── hardware.md               wiring table, pointer to firmware/README.md
├── .github/workflows/ci.yml      backend (SQLite + Postgres), Docker build, web, firmware
├── docker-compose.yml            Postgres + API + dashboard for local use
├── render.yaml                   Render Blueprint (managed Postgres + API + static dashboard)
├── package.json                  npm workspaces: packages/*, frontend, mobile
└── README.md
```

## Tech stack

| Layer | Technology |
| --- | --- |
| Device | ESP32 (Arduino via PlatformIO), MQ-135, MQ-4, DHT11, I2C 16x2 LCD, ArduinoJson |
| API | Python 3.13, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, uvicorn |
| Database | PostgreSQL 17 (production, Compose, CI); SQLite for quick local runs and tests |
| ML | scikit-learn 1.10 (HistGradientBoosting, isotonic calibration, quantile regression), NumPy |
| Auth | JWT (PyJWT, HS256), bcrypt passwords, SHA-256-hashed device keys |
| Web | React 19, TypeScript, Vite, TanStack Query, React Router, Recharts |
| Mobile | Expo (React Native) + TypeScript, `npm run mobile` |
| Shared | `@enose/shared` npm workspace package (API client + types) |
| Tooling | uv, ruff, pytest, npm workspaces, GitHub Actions, Docker, Render |

## Quick start

### 1. Backend (Python 3.13)

```bash
cd backend
python3.13 -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt                       # or: uv pip install -r requirements-dev.txt
cp .env.example .env                                      # defaults: SQLite file, dev secret

alembic upgrade head                                      # create tables
python -m app.cli create-admin --email you@example.com --name "You"   # prompts for a password
python -m app.cli seed-demo                               # optional: demo device + 48 h of simulated readings
uvicorn app.main:app --reload                             # http://localhost:8000/api/v1/docs
```

`seed-demo` prints a device key; keep it for the emulator. To use Postgres
locally, set `DATABASE_URL=postgresql://user:pass@localhost:5432/enose` in `.env`.

### 2. Web dashboard (Node 22)

```bash
npm install          # at the repository root: installs all workspaces
npm run web          # Vite dev server on http://localhost:5173, proxies /api to :8000
```

Sign in with the admin you created. The mobile app (Expo) starts with
`npm run mobile`.

### 3. No hardware? Run the device emulator

```bash
cd backend
python -m scripts.fake_device --key enk_... --url http://localhost:8000
```

It replays a simulated batch of fruit ageing in fast-forward (default: one
simulated hour per second, a reading every 5 s) and prints the truth next to the
API's verdict. Options: `--fruit Lemon`, `--interval 2`, `--speedup 43200`,
`--count 20`, `--seed 1`, and `--offline-burst 150` to queue 150 readings "while
offline" and upload them through `/ingest/batch` with their `age_s`, the way the
firmware does after a Wi-Fi outage. Each reading carries a `client_uid`, so
retries are never stored twice.

**New fruit, new batch.** When you swap the fruit in a chamber, press *New batch*
in the dashboard (or double-press BOOT on the device, which sends
`"new_batch": true` with the next reading). Otherwise the first verdicts for the new
fruit are averaged with the old fruit's readings, the trend compares it with the old
fruit, and the old "spoiled" alert would hide a new one.

### 4. Real device

Add a device on the **Devices** page, copy its key into
`firmware/include/config.h` with your Wi-Fi and the API URL, then build and flash
(see [firmware/README.md](firmware/README.md) and [docs/hardware.md](docs/hardware.md)).

### Or: everything with Docker Compose

```bash
docker compose up --build
docker compose exec backend python -m app.cli create-admin --email you@example.com
docker compose exec backend python -m app.cli seed-demo     # optional
```

Dashboard http://localhost:8080 · API http://localhost:8000/api/v1/docs. The
compose file has a clearly marked **development** `SECRET_KEY`; don't deploy it.

## Configuration

Backend settings come from environment variables or `backend/.env`
(documented in [backend/.env.example](backend/.env.example)).

| Variable | Default | Purpose |
| --- | --- | --- |
| `ENVIRONMENT` | `development` | `production` refuses to start without a strong `SECRET_KEY` |
| `DATABASE_URL` | SQLite `backend/enose.db` | Postgres URL in production (`postgres://` accepted) |
| `SECRET_KEY` | dev placeholder | JWT signing key, ≥ 32 random chars in production |
| `ACCESS_TOKEN_MINUTES` | `720` | Login lifetime |
| `CORS_ORIGINS` | `http://localhost:5173` | Allowed dashboard origins, comma-separated |
| `MODEL_PATH` | `app/ml/artifacts/model.joblib` | Model bundle |
| `SMOOTHING_WINDOW` | `5` | Readings averaged into each verdict |
| `SMOOTHING_MAX_AGE_S` | `120` | Max age of readings used for smoothing |
| `DEVICE_OFFLINE_AFTER_S` | `30` | Silence before a device shows as offline |
| `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD` | unset | Create an admin at startup if there are no users |
| `OMP_NUM_THREADS` | `1` in Docker/CI | Not an app setting; makes single-reading inference ~20× faster |
| `VITE_API_URL` (dashboard, build time) | same origin | API origin without `/api/v1` |

## How the ML works

1. **Simulator** (`backend/training/simulate.py`): 800 sessions of fruit ageing
   at different temperatures, with headspace gases (aroma, CO2, ethanol, amines,
   methane) driven by spoilage progress, and realistic MQ sensor behaviour
   (unit-to-unit variation, drift, noise, temperature/humidity effects, 12-bit ADC).
2. **Features** (`backend/app/ml/features.py`, shared by training and serving):
   compensated `log(Rs/R0)` for each sensor and their difference, the D0
   trigger, temperature, humidity, absolute humidity, fruit type, and the
   **per-day trend** of each sensor versus the same device's reading ~24 h earlier.
3. **Training** (`backend/training/train.py`): 20 % of sessions held out;
   logistic regression, random forest and gradient boosting compared with
   grouped 5-fold CV; the **one-standard-error rule** picks the cheapest model
   within one SD of the best; isotonic **calibration**; quantile regressors give
   a shelf-life **median and 80 % range**.
4. **Serving**: probabilities averaged over the last few readings; readings
   outside the training range are flagged.

Current model (from `backend/app/ml/artifacts/model_card.json`):

<!-- metrics:start -->
Model `2026.12.25-321e89f8` (hist gradient boosting), on held-out **simulated** sessions: accuracy **0.828**, macro F1 **0.832**, spoiled-called-fresh **0.4 %**, shelf-life MAE **3.52 days** (1.24 days when ≤ 10 days left), 80 % interval coverage **79.9 %**. Training data: 37,301 readings, 0 of them real.
<!-- metrics:end -->

**Limits, honestly:** these are scores on simulated fruit. Real accuracy is
unknown until the model is retrained on labelled recordings from a real device.
MQ sensors are cheap, cross-sensitive and drift; the ppm values shown are rough
estimates. Medium is the hardest class. Full details in [docs/ml.md](docs/ml.md).

## Data collection → retraining

```
Data Collection page            export                     retrain                      deploy
start session (fruit + true  →  GET /readings/export.csv →  python -m training.train  →  commit model.joblib
label), readings get labelled   ?labelled=true             --real exports/*.csv          + model_card.json
```

Real readings count 5× a simulated one and are grouped by session in the
splits. See [docs/ml.md § Retraining](docs/ml.md#6-retraining-with-real-data).

## Deployment

* **Render (recommended)**: `render.yaml` is a Blueprint that creates a managed
  Postgres, the API as a Docker web service (migrations run on start, health
  check `/api/v1/health`, generated `SECRET_KEY`) and the dashboard as a static
  site with an SPA rewrite. New → Blueprint → this repo, then fill in
  `CORS_ORIGINS` and `VITE_API_URL`.
* **Neon or Supabase** for the database: set `DATABASE_URL` to their connection
  string (keep `sslmode=require`) instead of the Render database.
* Any Docker host works for the API (`backend/Dockerfile`); the dashboard is
  static files.

Step-by-step guide, first admin, key rotation and backups:
[docs/deployment.md](docs/deployment.md).

## Security

* **Device keys** are 256-bit random tokens shown once; the server stores only a
  12-character lookup prefix and a SHA-256 hash, compared in constant time.
  Keys can be rotated or devices disabled from the dashboard.
* **Users** sign in with email + password (bcrypt). The API issues short-lived
  **JWTs** (HS256, `ACCESS_TOKEN_MINUTES`). Two roles: admin and viewer.
* **Login rate limit**: 10 failed attempts per client IP per 5 minutes → 429
  (in-process; per instance). Unknown emails take the same time as wrong
  passwords, so accounts can't be discovered by timing.
* **CORS** allows only the configured dashboard origins.
* **Production mode** refuses to start with the default or a short `SECRET_KEY`.
* **Secrets are never committed**: `.env`, `firmware/include/config.h` and local
  databases are git-ignored; Render generates `SECRET_KEY`; the Docker image runs
  as a non-root user.
* Use HTTPS in production; the firmware supports TLS with a pinned root CA.

## API overview

All routes are under `/api/v1`. Interactive docs: `/api/v1/docs`.
Auth column: **device** = `X-Device-Key` header, **user** = any signed-in user
(Bearer JWT), **admin** = admin role, **public** = none.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | public | Database and model status |
| POST | `/auth/login` | public | Email + password → JWT and user |
| GET | `/auth/config` | public | `{"signup": "open" \| "approval" \| "closed"}` so the sign-in page knows whether to offer sign-up |
| POST | `/auth/signup` | public | Create a **viewer** account (`SIGNUP_MODE`); open → signed in at once, approval → waits for an admin (approve on the Users page / `PATCH /users/{id} {"is_approved": true}`) |
| GET | `/auth/me` | user | Current user |
| POST | `/auth/change-password` | user | Change own password |
| GET, POST | `/users` | admin | List / create users |
| PATCH | `/users/{id}` | admin | Rename, change role, deactivate |
| GET | `/devices`, `/devices/{id}` | user | Devices with online status |
| POST | `/devices` | admin | Create device → key shown once |
| PATCH, DELETE | `/devices/{id}` | admin | Edit (name, fruit, circuit, active) / delete with history |
| POST | `/devices/{id}/rotate-key` | admin | New key; old one stops working |
| POST | `/devices/{id}/new-batch` | any user | New fruit went in: smoothing and the 24 h trend restart, open spoiled/medium alerts close; optional `{"fruit"}` |
| POST | `/ingest` | device | One reading (`age_s`, `client_uid` optional) → verdict, `duplicate` flag |
| POST | `/ingest/batch` | device | 1–100 queued readings in one transaction → `{accepted, duplicates, latest}`; retry-safe |
| POST | `/predict` | user | Score values without storing them |
| GET | `/overview` | user | Counts, open alerts, latest verdict per device |
| GET | `/readings` | user | Paginated history (filters: device, from/to, freshness, session, labelled) |
| GET | `/readings/latest` | user | Latest reading + verdict per device |
| GET | `/readings/export.csv` | user | CSV export (same filters); feeds `training.train --real` |
| GET | `/analytics/summary` | user | Counts and averages per class |
| GET | `/analytics/timeseries` | user | Hourly or daily buckets |
| GET | `/alerts` | user | Open / acknowledged / all alerts |
| POST | `/alerts/{id}/acknowledge`, `/alerts/acknowledge-all` | user | Acknowledge |
| GET, POST | `/sessions` | user | List / start labelled data-collection sessions |
| POST | `/sessions/{id}/stop` | user | Stop recording |
| GET | `/model` | user | Model card (version, data, metrics, importance) |

## Contributing

* **Branches**: work on a feature branch off `main` (`feat/...`, `fix/...`), open
  a pull request; CI must pass. Don't commit secrets, `.env` or `config.h`.
* **Backend** (from `backend/`):

  ```bash
  ruff check . && ruff format --check .
  pytest                                                   # SQLite
  TEST_DATABASE_URL=postgresql://user@localhost/enose_test pytest   # Postgres (drops tables!)
  alembic revision --autogenerate -m "..." && alembic upgrade head && alembic check
  uv pip compile pyproject.toml --universal --python-version 3.13 -o requirements.txt
  uv pip compile pyproject.toml --universal --python-version 3.13 --extra dev -o requirements-dev.txt
  ```

  Changing `scikit-learn` or the features means retraining:
  `python -m training.train` (then commit `model.joblib` and `model_card.json`).
* **Web** (repository root): `npm run typecheck`, `npm run web:build`, plus the
  frontend's own lint/test scripts (see `frontend/README.md`).
* **Firmware** (from `firmware/`): `cp include/config.example.h include/config.h && pio run`.
* CI (`.github/workflows/ci.yml`) runs all of the above, plus migrations and the
  test suite on a Postgres 17 service container and a Docker build of the API.
