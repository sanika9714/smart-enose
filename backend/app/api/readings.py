import csv
import io
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import Select, func, select
from sqlalchemy.orm import selectinload

from app.api.deps import DB, CurrentUser, is_online
from app.api.devices import device_out
from app.db import utcnow
from app.ml.predictor import ADVICE
from app.models import Alert, Device, Prediction, Reading
from app.schemas import Freshness, LatestOut, OverviewOut, ReadingOut, ReadingPage

router = APIRouter(tags=["readings"])

# Same columns training/train.py reads with --real.
EXPORT_COLUMNS = [
    "reading_id",
    "recorded_at",
    "device_id",
    "session_id",
    "fruit",
    "mq135_adc",
    "mq4_adc",
    "mq135_baseline_adc",
    "mq4_baseline_adc",
    "baseline_temperature_c",
    "baseline_humidity_pct",
    "gas_trigger",
    "temperature_c",
    "humidity_pct",
    "mq135_ppm",
    "mq4_ppm",
    "freshness",
    "shelf_life_days",
    "predicted_freshness",
    "confidence",
    "predicted_shelf_life_days",
]


def filtered(
    device_id: int | None,
    start: datetime | None,
    end: datetime | None,
    freshness: Freshness | None,
    session_id: int | None,
    labelled: bool | None,
) -> Select:
    q = select(Reading)
    if device_id is not None:
        q = q.where(Reading.device_id == device_id)
    if start is not None:
        q = q.where(Reading.recorded_at >= start)
    if end is not None:
        q = q.where(Reading.recorded_at < end)
    if freshness is not None:
        q = q.join(Reading.prediction).where(Prediction.freshness == freshness)
    if session_id is not None:
        q = q.where(Reading.session_id == session_id)
    if labelled is not None:
        q = q.where(Reading.label.is_not(None) if labelled else Reading.label.is_(None))
    return q


class Filters:
    def __init__(
        self,
        device_id: int | None = None,
        start: datetime | None = Query(None, alias="from"),
        end: datetime | None = Query(None, alias="to"),
        freshness: Freshness | None = None,
        session_id: int | None = None,
        labelled: bool | None = None,
    ):
        self.q = filtered(device_id, start, end, freshness, session_id, labelled)


@router.get("/readings", response_model=ReadingPage)
def list_readings(
    db: DB,
    _: CurrentUser,
    f: Annotated[Filters, Depends()],
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    total = db.scalar(select(func.count()).select_from(f.q.subquery()))
    rows = db.scalars(
        f.q.options(selectinload(Reading.prediction))
        .order_by(Reading.recorded_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return ReadingPage(total=total, items=rows)


@router.get("/readings/export.csv")
def export_readings(db: DB, _: CurrentUser, f: Annotated[Filters, Depends()]):
    """CSV of readings. ``freshness`` and ``shelf_life_days`` are ground truth
    (the session label; shelf life is unknown for real recordings, so blank).
    ``predicted_*`` columns are the model's output."""
    rows = db.scalars(
        f.q.options(selectinload(Reading.prediction)).order_by(Reading.recorded_at)
    ).all()

    def generate():
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(EXPORT_COLUMNS)
        for r in rows:
            p = r.prediction
            w.writerow(
                [
                    r.id,
                    r.recorded_at.isoformat(),
                    r.device_id,
                    r.session_id or "",
                    r.fruit,
                    r.mq135_adc,
                    r.mq4_adc,
                    r.mq135_baseline_adc,
                    r.mq4_baseline_adc,
                    r.baseline_temperature_c if r.baseline_temperature_c is not None else "",
                    r.baseline_humidity_pct if r.baseline_humidity_pct is not None else "",
                    int(r.gas_trigger),
                    r.temperature_c,
                    r.humidity_pct,
                    r.mq135_ppm,
                    r.mq4_ppm,
                    r.label or "",
                    "",
                    p.freshness if p else "",
                    p.confidence if p else "",
                    p.shelf_life_days if p else "",
                ]
            )
            yield buf.getvalue()
            buf.seek(0)
            buf.truncate()

    name = f"enose-readings-{utcnow():%Y%m%d-%H%M}.csv"
    return StreamingResponse(
        generate(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


def latest_for(db, device: Device) -> LatestOut:
    reading = db.scalar(
        select(Reading)
        .options(selectinload(Reading.prediction))
        .where(Reading.device_id == device.id)
        .order_by(Reading.recorded_at.desc())
        .limit(1)
    )
    advice = ADVICE[reading.prediction.freshness] if reading and reading.prediction else None
    return LatestOut(
        device=device_out(device),
        reading=ReadingOut.model_validate(reading) if reading else None,
        advice=advice,
    )


@router.get("/readings/latest", response_model=list[LatestOut])
def latest(db: DB, _: CurrentUser, device_id: int | None = None):
    q = select(Device).where(Device.is_active.is_(True)).order_by(Device.name)
    if device_id is not None:
        q = q.where(Device.id == device_id)
    return [latest_for(db, d) for d in db.scalars(q)]


@router.get("/overview", response_model=OverviewOut)
def overview(db: DB, _: CurrentUser):
    devices = db.scalars(
        select(Device).where(Device.is_active.is_(True)).order_by(Device.name)
    ).all()
    since = utcnow() - timedelta(hours=24)
    return OverviewOut(
        devices_total=len(devices),
        devices_online=sum(is_online(d.last_seen_at) for d in devices),
        readings_today=db.scalar(select(func.count(Reading.id)).where(Reading.recorded_at >= since))
        or 0,
        open_alerts=db.scalar(select(func.count(Alert.id)).where(Alert.acknowledged_at.is_(None)))
        or 0,
        latest=[latest_for(db, d) for d in devices],
    )
