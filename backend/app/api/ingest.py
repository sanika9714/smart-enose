from datetime import timedelta

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import DB, CurrentDevice, CurrentUser
from app.db import utcnow
from app.ml.features import SensorCircuit
from app.ml.predictor import ADVICE, ModelNotAvailable, Predictor, get_predictor
from app.models import CollectionSession, Device, Reading
from app.schemas import BatchIn, BatchOut, IngestOut, PredictIn, ReadingIn, VerdictOut
from app.services.alerts import raise_alerts, start_batch
from app.services.inference import circuit_for, raw_from, score_reading

router = APIRouter(tags=["ingest"])


def _predictor() -> Predictor:
    try:
        return get_predictor()
    except ModelNotAvailable as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e)) from e


def _out(reading: Reading, alert: bool, recording: bool, duplicate: bool = False) -> IngestOut:
    p = reading.prediction
    return IngestOut(
        freshness=p.freshness,
        confidence=p.confidence,
        shelf_life_days=p.shelf_life_days,
        alert=alert,
        recording=recording,
        duplicate=duplicate,
    )


def store_reading(
    db: Session, device: Device, body: ReadingIn, predictor: Predictor
) -> tuple[Reading, bool, bool, bool]:
    """Store, score and alert on one reading. Returns (reading, alert, recording, duplicate)."""
    if body.client_uid:
        existing = db.scalar(
            select(Reading).where(
                Reading.device_id == device.id, Reading.client_uid == body.client_uid
            )
        )
        if existing is not None:
            return existing, False, existing.session_id is not None, True

    recorded_at = utcnow() - timedelta(seconds=body.age_s)
    # A queued reading belongs to the session that was running when it was measured.
    session = db.scalar(
        select(CollectionSession).where(
            CollectionSession.device_id == device.id,
            CollectionSession.started_at <= recorded_at,
            (CollectionSession.ended_at.is_(None)) | (CollectionSession.ended_at > recorded_at),
        )
    )
    reading = Reading(
        device_id=device.id,
        recorded_at=recorded_at,
        fruit=body.fruit or device.fruit,
        **body.model_dump(exclude={"fruit", "firmware_version", "age_s", "new_batch"}),
        session_id=session.id if session else None,
        label=session.label if session else None,
        mq135_ppm=0.0,
        mq4_ppm=0.0,
    )
    if body.new_batch and (
        device.batch_started_at is None or recorded_at > device.batch_started_at
    ):
        start_batch(db, device, recorded_at)
    ppm = predictor.ppm(raw_from(reading), circuit_for(device))
    reading.mq135_ppm = round(ppm["mq135_ppm"], 2)
    reading.mq4_ppm = round(ppm["mq4_ppm"], 2)
    try:
        with db.begin_nested():  # savepoint: a racing duplicate only undoes this insert
            db.add(reading)
            db.flush()
    except IntegrityError:
        existing = db.scalar(
            select(Reading).where(
                Reading.device_id == device.id, Reading.client_uid == body.client_uid
            )
        )
        if existing is None:
            raise
        return existing, False, existing.session_id is not None, True

    prediction = score_reading(db, device, reading)
    alert = raise_alerts(db, device, reading, prediction)
    if body.firmware_version:
        device.firmware_version = body.firmware_version
    return reading, alert, session is not None, False


@router.post("/ingest", response_model=IngestOut)
def ingest(body: ReadingIn, device: CurrentDevice, db: DB):
    """Called by the ESP32 every few seconds with header ``X-Device-Key``."""
    predictor = _predictor()
    reading, alert, recording, duplicate = store_reading(db, device, body, predictor)
    device.last_seen_at = utcnow()
    db.commit()
    return _out(reading, alert, recording, duplicate)


@router.post("/ingest/batch", response_model=BatchOut)
def ingest_batch(body: BatchIn, device: CurrentDevice, db: DB):
    """Upload readings queued while offline (oldest first is not required).

    All readings are stored in one transaction; retrying the same batch is safe
    when every reading carries a ``client_uid``.
    """
    predictor = _predictor()
    results = []
    # Oldest first, so smoothing and alerts see readings in the order they happened.
    for item in sorted(body.readings, key=lambda r: -r.age_s):
        results.append(store_reading(db, device, item, predictor))
    device.last_seen_at = utcnow()
    db.commit()
    newest = max(results, key=lambda r: r[0].recorded_at)
    return BatchOut(
        accepted=sum(not r[3] for r in results),
        duplicates=sum(r[3] for r in results),
        latest=_out(newest[0], any(r[1] for r in results), newest[2], newest[3]),
    )


@router.post("/predict", response_model=VerdictOut)
def predict(body: PredictIn, _: CurrentUser):
    """Score one set of values without storing it (manual testing)."""
    predictor = _predictor()
    v = predictor.predict([raw_from(body)], SensorCircuit())[0]
    return VerdictOut(
        freshness=v.freshness,
        confidence=round(v.confidence, 4),
        probabilities={k: round(p, 4) for k, p in v.probabilities.items()},
        shelf_life_days=v.shelf_life_days,
        shelf_life_low=v.shelf_life_low,
        shelf_life_high=v.shelf_life_high,
        advice=ADVICE[v.freshness],
        out_of_range=v.out_of_range,
        model_version=predictor.version,
    )
