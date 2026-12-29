"""Raise alerts from new readings. One open alert per device and kind."""

from __future__ import annotations

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Alert, Device, Prediction, Reading

# Several readings in a row at an ADC limit mean something is wrong with the
# measurement, not the fruit: 0 = sensor disconnected; 4095 = output above the
# ESP32's ~3.3 V input range (5 V MQ module without a voltage divider).
FAULT_READINGS = 3


def _stuck_sensors(db: Session, device_id: int, until, level: int) -> list[str]:
    last = db.execute(
        select(Reading.mq135_adc, Reading.mq4_adc)
        .where(Reading.device_id == device_id, Reading.recorded_at <= until)
        .order_by(Reading.recorded_at.desc())
        .limit(FAULT_READINGS)
    ).all()
    if len(last) < FAULT_READINGS:
        return []
    return [
        name for i, name in enumerate(("MQ-135", "MQ-4")) if all(row[i] == level for row in last)
    ]


def _open_kinds(db: Session, device_id: int) -> set[str]:
    return set(
        db.scalars(
            select(Alert.kind).where(Alert.device_id == device_id, Alert.acknowledged_at.is_(None))
        )
    )


def raise_alerts(db: Session, device: Device, reading: Reading, prediction: Prediction) -> bool:
    """Add alerts for this reading. Returns True if a new alert was created."""
    open_kinds = _open_kinds(db, device.id)
    new: list[Alert] = []

    dead = _stuck_sensors(db, device.id, reading.recorded_at, 0)
    if dead and "sensor_fault" not in open_kinds:
        new.append(
            Alert(
                kind="sensor_fault",
                severity="warning",
                message=f"{' and '.join(dead)} has read 0 for the last {FAULT_READINGS} "
                "readings: the sensor looks disconnected. Check its wiring and power.",
            )
        )
    maxed = _stuck_sensors(db, device.id, reading.recorded_at, 4095)
    if maxed and "sensor_saturated" not in open_kinds:
        new.append(
            Alert(
                kind="sensor_saturated",
                severity="warning",
                message=f"{' and '.join(maxed)} is at the top of the ESP32's input range, so "
                "higher gas levels can't be measured. Add a voltage divider on the sensor "
                "output and set the device's divider gain.",
            )
        )

    fruit = reading.fruit.lower()
    if prediction.freshness == "Spoiled" and "spoiled" not in open_kinds:
        new.append(
            Alert(
                kind="spoiled",
                severity="critical",
                message=f"{reading.fruit} in {device.name} has spoiled "
                f"({prediction.confidence:.0%} confidence). Remove it.",
            )
        )
    elif prediction.freshness == "Medium" and not open_kinds & {"medium", "spoiled"}:
        new.append(
            Alert(
                kind="medium",
                severity="warning",
                message=f"{reading.fruit} in {device.name} is ageing: about "
                f"{prediction.shelf_life_days:.0f} days left. "
                f"Use the {fruit} soon or refrigerate it.",
            )
        )

    for alert in new:
        alert.device_id = device.id
        alert.reading_id = reading.id  # caller flushes the reading first
        db.add(alert)
    return bool(new)


def start_batch(db: Session, device: Device, at, by_user_id: int | None = None) -> None:
    """New fruit went in at ``at``: later smoothing/trends ignore older readings, and
    open freshness alerts (about the previous fruit) are closed."""
    device.batch_started_at = at
    db.execute(
        update(Alert)
        .where(
            Alert.device_id == device.id,
            Alert.acknowledged_at.is_(None),
            Alert.kind.in_(("spoiled", "medium")),
        )
        .values(acknowledged_at=at, acknowledged_by_id=by_user_id)
    )
