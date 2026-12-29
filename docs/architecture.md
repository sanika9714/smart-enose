# Architecture

## Components

```mermaid
flowchart LR
    subgraph Device["E-Nose device (firmware/)"]
        S["MQ-135 · MQ-4 · DHT11<br/>gas D0 trigger"] --> ESP["ESP32<br/>baseline calibration<br/>RAM offline queue"]
        ESP --> LCD["16x2 LCD + buzzer"]
    end

    subgraph Server["API (backend/)"]
        API["FastAPI /api/v1"] --> ML["Predictor<br/>features.py + model.joblib"]
        API --> DB[("PostgreSQL<br/>(SQLite in dev)")]
    end

    subgraph Clients
        WEB["Web dashboard (frontend/)<br/>React + Vite"]
        MOB["Mobile app (mobile/)"]
        SH["@enose/shared<br/>(packages/shared)<br/>API client, types"]
        WEB --- SH
        MOB --- SH
    end

    ESP -- "POST /ingest, /ingest/batch<br/>X-Device-Key" --> API
    API -- "verdict JSON" --> ESP
    WEB -- "JWT bearer<br/>REST" --> API
    MOB -- "JWT bearer<br/>REST" --> API
    FAKE["scripts/fake_device.py<br/>(emulator)"] -. "same API as the device" .-> API
```

| Component | Folder | Responsibility |
| --- | --- | --- |
| Firmware | `firmware/` | Warm-up, clean-air baseline, read sensors every `SEND_INTERVAL_MS` (default 10 s), queue while offline, upload, show the verdict, buzz on alerts. Sends **raw** ADC values; no maths on the device. |
| API | `backend/app/` | Device and user auth, storing readings, scoring them, smoothing, alerts, analytics, CSV export, labelled data collection, model card. |
| ML | `backend/app/ml/`, `backend/training/` | Feature code shared by training and serving; simulator; training pipeline; the shipped model bundle. See [ml.md](ml.md). |
| Database | Postgres (prod) / SQLite (dev, tests) | Schema managed by Alembic (`backend/alembic/`). |
| Web dashboard | `frontend/` | Login-protected dashboard (Overview, Live Monitor, Analytics, Alerts, Devices, Data Collection, Model, Users) plus one public page. See `frontend/README.md`. |
| Shared client | `packages/shared/` | `@enose/shared`: typed API client, types, formatting and design tokens used by the web and mobile apps. |
| Mobile | `mobile/` | Expo (React Native) app using `@enose/shared` (being built by the UI work). |

The backend is a single stateless process except for the in-memory failed-login
counter and the model loaded once per process (`get_predictor()` is cached).

## Data flow

1. **Boot**: the device warms up the MQ heaters and captures a clean-air
   baseline ADC value for each sensor plus the temperature/humidity at that moment.
2. **Every interval** it reads both sensors, the D0 trigger and the DHT11, and
   posts them to `POST /api/v1/ingest` with its key, a `client_uid` and `age_s = 0`.
3. **The API** converts ADC counts to compensated `Rs/R0` ratios, estimates
   display ppm, builds features (including the 24 h trend from an earlier reading
   of the same device), predicts, smooths over recent readings, stores the reading
   and prediction, raises alerts, and replies with a compact verdict.
4. **The dashboard** polls the read endpoints (`/overview`, `/readings/latest`,
   `/analytics/*`, `/alerts`) with a JWT.
5. **Data collection**: a user starts a labelled session for a device
   (`POST /sessions`, label Fresh/Medium/Spoiled); readings measured during it get
   that label. `GET /readings/export.csv?labelled=true` produces the file that
   `python -m training.train --real` consumes. See [ml.md](ml.md#retraining-with-real-data).

### Offline queue and batch upload

When Wi-Fi or the server is unavailable the firmware keeps readings in a RAM ring
buffer (`QUEUE_CAPACITY`, default 180 readings ≈ 30 min; the oldest are dropped
when full). Once it can reach the server again it drains the queue with
`POST /api/v1/ingest/batch` (`BATCH_MAX` readings per request, default 25; the
server accepts 1–100):

* Each reading carries `age_s`, the seconds between measuring and sending
  (0 – 604 800, i.e. at most 7 days). The server stores
  `recorded_at = now − age_s`, so history and charts show when it was measured.
* Each reading carries a `client_uid` (unique per device, e.g. `<boot id>-<seq>`).
  A reading whose `(device_id, client_uid)` already exists is not stored again;
  the single endpoint replies with `"duplicate": true`, the batch counts it in
  `duplicates`. A unique constraint (`uq_readings_device_client_uid`) backs this
  up in the database. Retrying a request after a timeout is therefore safe.
* The batch is processed oldest first in **one transaction** and returns
  `{accepted, duplicates, latest}` where `latest` is the verdict for the newest
  reading.
* A queued reading joins the data-collection session that was running **when it
  was measured**, not when it arrived.
* Smoothing only looks at readings measured before the one being scored, so a
  late upload never borrows "future" readings.

## Request lifecycle: `POST /api/v1/ingest`

```mermaid
sequenceDiagram
    autonumber
    participant D as ESP32
    participant A as FastAPI (ingest.py)
    participant Auth as deps.current_device
    participant I as services/inference.py
    participant M as Predictor (model.joblib)
    participant DB as PostgreSQL

    D->>A: POST /api/v1/ingest {raw ADC, baselines, DHT11, age_s, client_uid}<br/>X-Device-Key: enk_...
    A->>A: Pydantic validation (ReadingIn) → 422 on bad values
    A->>Auth: look up device by key prefix (first 12 chars)
    Auth->>DB: SELECT device WHERE api_key_prefix = ?
    Auth->>Auth: constant-time compare SHA-256(key) → 401 / 403 if disabled
    A->>DB: SELECT reading WHERE device_id, client_uid (dedup)
    alt client_uid already stored
        A-->>D: 200 {..., "duplicate": true} (nothing written)
    else new reading
        A->>DB: find collection session running at recorded_at = now − age_s
        A->>M: estimated ppm (display only)
        A->>DB: INSERT reading (flush)
        A->>I: score_reading()
        I->>DB: up to SMOOTHING_WINDOW−1 earlier readings (≤ SMOOTHING_MAX_AGE_S old)
        I->>DB: for each, the reading ~24 h earlier (12–36 h window) for trend features
        I->>M: predict_proba + shelf-life quantiles (10/50/90 %)
        I->>I: average probabilities → smoothed verdict
        I->>DB: INSERT prediction
        A->>DB: raise_alerts(): spoiled / medium / sensor_fault (one open alert per kind)
        A->>DB: UPDATE device.last_seen_at, firmware_version; COMMIT
        A-->>D: 200 {freshness, confidence, shelf_life_days, alert, recording, duplicate}
    end
```

The reply is intentionally small because the firmware parses it with a fixed
buffer. If the model file is missing or was trained on different features the
endpoint returns **503** and nothing is stored.

### Alerts

`app/services/alerts.py` keeps at most one *open* (unacknowledged) alert per
device and kind:

| Kind | Severity | Raised when |
| --- | --- | --- |
| `spoiled` | critical | Smoothed verdict is Spoiled |
| `medium` | warning | Smoothed verdict is Medium and no open `medium`/`spoiled` alert |
| `sensor_fault` | warning | An MQ reading is exactly 0 or 4095 (ADC rail: wiring/power fault) |

## Database schema

Generated from `backend/app/models.py` (timestamps are timezone-aware UTC via the
`UTCDateTime` type).

```mermaid
erDiagram
    users {
        int id PK
        string email UK "unique, lower-cased"
        string name
        string password_hash "bcrypt"
        string role "admin | viewer"
        bool is_active
        datetime created_at
    }
    devices {
        int id PK
        string name
        string location
        string fruit "Orange | Lemon | Sweet lime"
        string api_key_prefix UK "first 12 chars of the key"
        string api_key_hash "SHA-256 of the key"
        string firmware_version
        float supply_v
        float adc_ref_v
        float divider_gain
        bool is_active
        datetime last_seen_at
        datetime created_at
    }
    collection_sessions {
        int id PK
        int device_id FK
        string fruit
        string label "Fresh | Medium | Spoiled"
        text notes
        int started_by_id FK
        datetime started_at
        datetime ended_at "NULL while recording"
    }
    readings {
        int id PK
        int device_id FK
        datetime recorded_at "now - age_s"
        string fruit
        int mq135_adc
        int mq4_adc
        int mq135_baseline_adc
        int mq4_baseline_adc
        float baseline_temperature_c
        float baseline_humidity_pct
        bool gas_trigger
        float temperature_c
        float humidity_pct
        float mq135_ppm "display estimate"
        float mq4_ppm "display estimate"
        int uptime_s
        int session_id FK
        string label "ground truth while recording"
        string client_uid "unique per device"
    }
    predictions {
        int id PK
        int reading_id FK,UK
        string freshness "smoothed verdict"
        string raw_freshness "this reading alone"
        float prob_fresh
        float prob_medium
        float prob_spoiled
        float confidence
        float shelf_life_days
        float shelf_life_low
        float shelf_life_high
        bool out_of_range
        string model_version
        datetime created_at
    }
    alerts {
        int id PK
        int device_id FK
        int reading_id FK
        string kind "spoiled | medium | sensor_fault"
        string severity "critical | warning"
        string message
        datetime created_at
        datetime acknowledged_at
        int acknowledged_by_id FK
    }

    devices ||--o{ readings : "records (cascade delete)"
    devices ||--o{ collection_sessions : "has (cascade delete)"
    devices ||--o{ alerts : "raises (cascade delete)"
    collection_sessions |o--o{ readings : "labels (set null)"
    readings ||--o| predictions : "scored as (cascade delete)"
    readings |o--o{ alerts : "triggered (set null)"
    users |o--o{ collection_sessions : "started (set null)"
    users |o--o{ alerts : "acknowledged (set null)"
```

Indexes: `readings (device_id, recorded_at)`, `readings.recorded_at`,
`readings.session_id`, unique `readings (device_id, client_uid)`,
`predictions.freshness`, `alerts.device_id`, `alerts.created_at`,
`collection_sessions.device_id`, unique `users.email`, unique
`devices.api_key_prefix`.

Migrations live in `backend/alembic/versions/`. After changing `models.py`:

```bash
cd backend
alembic revision --autogenerate -m "describe the change"
alembic upgrade head
alembic check        # fails if models and migrations disagree (CI runs this on Postgres)
```

## Authentication and roles

| Caller | Credential | Where checked |
| --- | --- | --- |
| Device | `X-Device-Key: enk_<43 chars>` (256-bit random). Stored as prefix + SHA-256 hash; shown once at creation/rotation. | `app/api/deps.py: current_device` |
| User | `Authorization: Bearer <JWT>` from `POST /auth/login` (HS256, `SECRET_KEY`, expires after `ACCESS_TOKEN_MINUTES`) | `current_user` / `admin_user` |

**Viewers** can read everything, acknowledge alerts and run data-collection
sessions. **Admins** additionally manage devices (create, edit, rotate key,
delete) and users.

## Batches of fruit

`devices.batch_started_at` marks when the current fruit went in. It is set by
`POST /api/v1/devices/{id}/new-batch` (any signed-in user) or by a reading with
`"new_batch": true` (the device's BOOT double-press), both through
`app.services.alerts.start_batch`. From then on:

* verdict smoothing (`app.services.inference.score_reading`) ignores older readings;
* the trend lookup (`past_for`) only considers readings from the current batch, matching
  training, where every simulated session is one batch;
* open `spoiled` / `medium` alerts for the device are closed, so the new fruit can raise
  its own.

