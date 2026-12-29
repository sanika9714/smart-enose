# Deployment

The repository ships a [Render](https://render.com) Blueprint (`render.yaml`)
that creates everything in one go:

| Resource | Name | What it is |
| --- | --- | --- |
| Postgres 17 | `enose-db` | Managed database |
| Web service (Docker) | `enose-api` | `backend/Dockerfile`; runs `alembic upgrade head`, then uvicorn |
| Static site | `enose-dashboard` | `npm ci && npm run build -w frontend`, publishes `frontend/dist` |

The plans in `render.yaml` are `free` so you can try it at no cost. Two limits
matter for a real device:

* Free web services **sleep after 15 minutes without traffic**. A device posting
  every 10 s keeps it awake, but the first request after a sleep takes ~1 min.
  The firmware's offline queue covers the gap. Use `starter` for 24/7 use.
* Free Postgres databases **expire after 30 days**. Use a paid plan (or Neon /
  Supabase, below) for data you want to keep.

## Step by step (Render)

1. Push the repository to GitHub (the Blueprint deploys the branch you pick).
2. In Render: **New → Blueprint**, connect the repository, choose the branch.
3. Render reads `render.yaml` and asks for the values marked `sync: false`:
   * `CORS_ORIGINS` (on `enose-api`): the dashboard's URL, e.g.
     `https://enose-dashboard.onrender.com`. Several origins are comma-separated.
     No trailing slash.
   * `VITE_API_URL` (on `enose-dashboard`): the API's URL **without** `/api/v1`,
     e.g. `https://enose-api.onrender.com`.
   * `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD` (optional, see below).

   The service URLs are `https://<service-name>.onrender.com` unless the name is
   taken; if Render picks a different one, update the two variables afterwards
   (the dashboard must be rebuilt after changing `VITE_API_URL`, because Vite
   bakes it in at build time: **Manual Deploy → Clear build cache & deploy**).
4. **Apply**. Render creates the database, generates `SECRET_KEY`, wires
   `DATABASE_URL` from the database and deploys both services. The API's
   health check is `GET /api/v1/health`.
5. Open the dashboard URL and sign in.

## Environment variables

All settings are read by `backend/app/core/config.py`. See `backend/.env.example`.

| Variable | Default | Production notes |
| --- | --- | --- |
| `ENVIRONMENT` | `development` | Set to `production`: the API then refuses to start without a real `SECRET_KEY`. The Docker image defaults to `production`. |
| `DATABASE_URL` | SQLite `backend/enose.db` (image: `/app/data/enose.db`) | Postgres URL. `postgres://` and `postgresql://` are converted to the psycopg driver automatically. |
| `SECRET_KEY` | dev placeholder | ≥ 32 random characters. Render generates one. Changing it signs everyone out. |
| `ACCESS_TOKEN_MINUTES` | `720` | Login lifetime. |
| `CORS_ORIGINS` | `http://localhost:5173` | Dashboard origin(s), comma-separated. |
| `MODEL_PATH` | `app/ml/artifacts/model.joblib` | Only if you ship the model elsewhere. |
| `SMOOTHING_WINDOW` | `5` | Readings averaged into each verdict. |
| `SMOOTHING_MAX_AGE_S` | `120` | Ignore readings measured longer ago than this when smoothing. |
| `DEVICE_OFFLINE_AFTER_S` | `30` | Device shown offline after this much silence. Raise it if you lengthen the firmware's send interval. |
| `FIRST_ADMIN_EMAIL`, `FIRST_ADMIN_PASSWORD` | unset | Creates an admin at startup **only when there are no users**. |
| `PORT` | `8000` | Set by the platform. |
| `OMP_NUM_THREADS` | image: `1` | Not an app setting. Keeps scikit-learn from starting OpenMP threads for each single-reading prediction (≈1.2 s → ≈0.05 s per ingest in testing). |
| `PGTZ` | image: `UTC` | Not an app setting. Makes Postgres return UTC timestamps. |
| `VITE_API_URL` | same origin | Dashboard build-time variable: the API origin, without `/api/v1`. |

## The first admin

Either:

* set `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` before the first deploy, sign
  in, change the password in the dashboard, then **delete both variables**; or
* open a shell on the API service (Render: **Shell** tab, paid plans) and run

  ```bash
  python -m app.cli create-admin --email you@example.com --name "Your Name"
  ```

  It prompts for the password. Running it for an existing email makes that user
  an admin and resets their password, which is also how you recover a lost admin.

Then add other people under **Users** (admin or viewer).

## Connecting a device

1. **Devices → Add device** in the dashboard. Copy the key (`enk_...`); it is
   shown once.
2. Put the key and `API_BASE_URL` (the API origin, e.g.
   `https://enose-api.onrender.com`, no trailing slash) into
   `firmware/include/config.h`. For `https://` also paste the root CA (see
   `firmware/README.md`).
3. Flash and power it on. It appears as online within one send interval.

## Rotating keys and secrets

* **Device key**: Devices → *Rotate key* (`POST /api/v1/devices/{id}/rotate-key`).
  The old key stops working immediately; update `config.h` and reflash. Disable a
  lost device instead of deleting it if you want to keep its history.
* **`SECRET_KEY`**: change it in the service's Environment tab and redeploy. All
  logins become invalid; users sign in again. Device keys are unaffected (they
  are stored as SHA-256 hashes, not signed with this key).
* **Database password**: rotate in Render's database page; `DATABASE_URL` is
  linked with `fromDatabase`, so redeploy the API to pick it up.

## Backups

* Render paid Postgres plans include daily backups and point-in-time recovery.
  Free databases have none.
* Manual dump at any time (use the database's *External Database URL*):

  ```bash
  pg_dump --format=custom --no-owner "$EXTERNAL_DATABASE_URL" > enose-$(date +%F).dump
  pg_restore --no-owner --clean --if-exists -d "$TARGET_DATABASE_URL" enose-2026-12-25.dump
  ```

* For retraining, the dashboard's CSV export (`GET /api/v1/readings/export.csv`)
  is the useful backup of labelled data.

## Alternative: Neon or Supabase for the database

Any Postgres works. To use [Neon](https://neon.tech) or
[Supabase](https://supabase.com) (both have free tiers that do not expire):

1. Create a project and copy its connection string. Keep `?sslmode=require`.
   For Supabase use the **session pooler** or direct connection string, not the
   transaction pooler (port 6543), because SQLAlchemy keeps its own pool.
2. Delete the `databases:` block and the `fromDatabase` entry from `render.yaml`
   (or edit the service afterwards) and set `DATABASE_URL` to that string.
3. Deploy. Migrations run on every start of the API container.

The API image runs anywhere Docker does (Fly.io, Railway, a VPS); give it
`DATABASE_URL`, `SECRET_KEY`, `ENVIRONMENT=production` and `CORS_ORIGINS`. The
dashboard is plain static files plus an SPA fallback to `/index.html`.

## Running more than one API instance

The failed-login rate limiter is kept in process memory
(`backend/app/api/auth.py`), so each instance counts separately. With several
instances, add rate limiting at the proxy or move the counter to Redis.

## Local stack with Docker Compose

```bash
docker compose up --build
docker compose exec backend python -m app.cli create-admin --email you@example.com
```

Dashboard on http://localhost:8080, API on http://localhost:8000. The compose
file uses a clearly marked development `SECRET_KEY`; never deploy it as is.
