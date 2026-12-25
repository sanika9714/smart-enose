from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser
from app.db import utcnow
from app.models import Prediction, Reading
from app.schemas import ClassStats, SummaryOut, TimeBucket

router = APIRouter(prefix="/analytics", tags=["analytics"])
MAX_POINTS = 200_000


def _window(start: datetime | None, end: datetime | None) -> tuple[datetime, datetime]:
    end = end or utcnow()
    return start or end - timedelta(days=7), end


def _base(device_id, start, end):
    q = (
        select(Reading, Prediction)
        .join(Prediction, Prediction.reading_id == Reading.id)
        .where(Reading.recorded_at >= start, Reading.recorded_at < end)
    )
    if device_id is not None:
        q = q.where(Reading.device_id == device_id)
    return q


def _mean(vals):
    vals = [v for v in vals if v is not None]
    return round(sum(vals) / len(vals), 2) if vals else None


@router.get("/summary", response_model=SummaryOut)
def summary(
    db: DB,
    _: CurrentUser,
    device_id: int | None = None,
    start: datetime | None = Query(None, alias="from"),
    end: datetime | None = Query(None, alias="to"),
):
    start, end = _window(start, end)
    cols = (
        Prediction.freshness,
        func.count(Reading.id),
        func.avg(Reading.mq135_ppm),
        func.avg(Reading.mq4_ppm),
        func.avg(Reading.temperature_c),
        func.avg(Reading.humidity_pct),
        func.avg(Prediction.confidence),
    )
    q = (
        select(*cols)
        .join(Prediction, Prediction.reading_id == Reading.id)
        .where(Reading.recorded_at >= start, Reading.recorded_at < end)
        .group_by(Prediction.freshness)
    )
    if device_id is not None:
        q = q.where(Reading.device_id == device_id)
    by_class = {
        lab: ClassStats(
            count=0, mq135_ppm=None, mq4_ppm=None, temperature_c=None, humidity_pct=None
        )
        for lab in ("Fresh", "Medium", "Spoiled")
    }
    total, conf_sum = 0, 0.0
    for label, n, mq135, mq4, t, h, conf in db.execute(q):
        r = lambda v: round(float(v), 2) if v is not None else None  # noqa: E731
        by_class[label] = ClassStats(
            count=n, mq135_ppm=r(mq135), mq4_ppm=r(mq4), temperature_c=r(t), humidity_pct=r(h)
        )
        total += n
        conf_sum += float(conf or 0) * n
    return SummaryOut(
        total=total,
        by_class=by_class,
        average_confidence=round(conf_sum / total, 4) if total else None,
    )


@router.get("/timeseries", response_model=list[TimeBucket])
def timeseries(
    db: DB,
    _: CurrentUser,
    device_id: int | None = None,
    start: datetime | None = Query(None, alias="from"),
    end: datetime | None = Query(None, alias="to"),
    bucket: Literal["hour", "day"] = "hour",
):
    """Readings grouped into hourly or daily buckets. Grouping runs in Python so the
    same code works on SQLite and Postgres."""
    start, end = _window(start, end)
    rows = db.execute(
        _base(device_id, start, end).order_by(Reading.recorded_at).limit(MAX_POINTS)
    ).all()
    buckets: dict[datetime, list] = {}
    for reading, pred in rows:
        t = reading.recorded_at
        key = t.replace(minute=0, second=0, microsecond=0)
        if bucket == "day":
            key = key.replace(hour=0)
        buckets.setdefault(key, []).append((reading, pred))
    out = []
    for key in sorted(buckets):
        items = buckets[key]
        counts = {
            lab: sum(p.freshness == lab for _, p in items) for lab in ("Fresh", "Medium", "Spoiled")
        }
        out.append(
            TimeBucket(
                start=key,
                fresh=counts["Fresh"],
                medium=counts["Medium"],
                spoiled=counts["Spoiled"],
                mq135_ppm=_mean(r.mq135_ppm for r, _ in items),
                mq4_ppm=_mean(r.mq4_ppm for r, _ in items),
                temperature_c=_mean(r.temperature_c for r, _ in items),
                humidity_pct=_mean(r.humidity_pct for r, _ in items),
            )
        )
    return out
