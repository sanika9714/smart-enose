"""Score readings with the model, smoothing over the device's recent readings."""

from __future__ import annotations

from datetime import datetime, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.ml.features import TREND_MAX_H, TREND_MIN_H, TREND_TARGET_H, SensorCircuit
from app.ml.predictor import ADVICE, LABELS, Predictor, Verdict, get_predictor
from app.models import Device, Prediction, Reading


def circuit_for(device: Device) -> SensorCircuit:
    return SensorCircuit(device.supply_v, device.adc_ref_v, device.divider_gain)


def raw_from(obj) -> dict:
    """Model input fields from a Reading row or a request body."""
    return {
        "mq135_adc": obj.mq135_adc,
        "mq4_adc": obj.mq4_adc,
        "mq135_baseline_adc": obj.mq135_baseline_adc,
        "mq4_baseline_adc": obj.mq4_baseline_adc,
        "baseline_temperature_c": obj.baseline_temperature_c
        if obj.baseline_temperature_c is not None
        else obj.temperature_c,
        "baseline_humidity_pct": obj.baseline_humidity_pct
        if obj.baseline_humidity_pct is not None
        else obj.humidity_pct,
        "gas_trigger": int(obj.gas_trigger),
        "temperature_c": obj.temperature_c,
        "humidity_pct": obj.humidity_pct,
        "fruit": obj.fruit,
    }


def past_for(
    db: Session, reading: Reading, batch_start: datetime | None = None
) -> tuple[dict, float] | None:
    """The earlier reading used for the trend features: same device, fruit and
    batch, closest to TREND_TARGET_H before, within [TREND_MIN_H, TREND_MAX_H]."""
    t = reading.recorded_at
    target = t - timedelta(hours=TREND_TARGET_H)
    earliest = t - timedelta(hours=TREND_MAX_H)
    if batch_start is not None:
        earliest = max(earliest, batch_start)
    base = select(Reading).where(
        Reading.device_id == reading.device_id,
        Reading.fruit == reading.fruit,
        Reading.recorded_at >= earliest,
        Reading.recorded_at <= t - timedelta(hours=TREND_MIN_H),
    )
    # Two indexed lookups (nearest before and after the target) instead of an
    # ORDER BY abs(...) that can't use the index.
    before = db.scalar(
        base.where(Reading.recorded_at <= target).order_by(Reading.recorded_at.desc()).limit(1)
    )
    after = db.scalar(
        base.where(Reading.recorded_at > target).order_by(Reading.recorded_at).limit(1)
    )
    found = [r for r in (before, after) if r is not None]
    if not found:
        return None
    past = min(found, key=lambda r: abs((r.recorded_at - target).total_seconds()))
    return raw_from(past), (t - past.recorded_at).total_seconds() / 3600


def smoothed_verdict(verdicts: list[Verdict]) -> Verdict:
    """Combine the current reading's verdict (first) with recent ones."""
    probs = Predictor.combine([v.probabilities for v in verdicts])
    label = max(probs, key=probs.get)
    if label == "Spoiled":
        mid = low = high = 0.0
    else:
        mid = float(np.mean([v.shelf_life_days for v in verdicts]))
        low = float(np.mean([v.shelf_life_low for v in verdicts]))
        high = float(np.mean([v.shelf_life_high for v in verdicts]))
    return Verdict(
        probs,
        label,
        probs[label],
        round(mid, 1),
        round(low, 1),
        round(high, 1),
        verdicts[0].out_of_range,
    )


def score_reading(db: Session, device: Device, reading: Reading) -> Prediction:
    s = get_settings()
    predictor = get_predictor()
    oldest = reading.recorded_at - timedelta(seconds=s.smoothing_max_age_s)
    batch_start = device.batch_started_at
    if batch_start is not None and batch_start > oldest:
        oldest = batch_start  # don't average in the previous batch of fruit
    recent = db.scalars(
        select(Reading)
        .where(
            Reading.device_id == device.id,
            Reading.id != reading.id,
            # Only readings measured before this one (queued uploads can arrive late).
            Reading.recorded_at <= reading.recorded_at,
            Reading.recorded_at >= oldest,
        )
        .order_by(Reading.recorded_at.desc())
        .limit(max(0, s.smoothing_window - 1))
    ).all()
    window = [reading, *recent]
    pasts = [past_for(db, r, batch_start) for r in window]
    verdicts = predictor.predict([raw_from(r) for r in window], circuit_for(device), pasts)
    final = smoothed_verdict(verdicts)
    p = final.probabilities
    prediction = Prediction(
        freshness=final.freshness,
        raw_freshness=verdicts[0].freshness,
        prob_fresh=round(p["Fresh"], 4),
        prob_medium=round(p["Medium"], 4),
        prob_spoiled=round(p["Spoiled"], 4),
        confidence=round(final.confidence, 4),
        shelf_life_days=final.shelf_life_days,
        shelf_life_low=final.shelf_life_low,
        shelf_life_high=final.shelf_life_high,
        out_of_range=final.out_of_range,
        model_version=predictor.version,
    )
    reading.prediction = prediction
    return prediction


__all__ = ["ADVICE", "LABELS", "circuit_for", "raw_from", "score_reading", "smoothed_verdict"]
