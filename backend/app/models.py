"""Database tables."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, UTCDateTime, utcnow

FRESHNESS = ("Fresh", "Medium", "Spoiled")
ROLES = ("admin", "viewer")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16), default="viewer")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # False for self sign-ups waiting for an admin (SIGNUP_MODE=approval).
    is_approved: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    location: Mapped[str | None] = mapped_column(String(200))
    fruit: Mapped[str] = mapped_column(String(32), default="Orange")
    # The key itself is shown once at creation; only a prefix and hash are kept.
    api_key_prefix: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    api_key_hash: Mapped[str] = mapped_column(String(64))
    firmware_version: Mapped[str | None] = mapped_column(String(32))
    # Sensor board electrics (see app.ml.features.SensorCircuit).
    supply_v: Mapped[float] = mapped_column(Float, default=5.0)
    adc_ref_v: Mapped[float] = mapped_column(Float, default=3.3)
    divider_gain: Mapped[float] = mapped_column(Float, default=1.0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # When the current batch of fruit went in. Trend features and smoothing only
    # use readings from the current batch.
    batch_started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class CollectionSession(Base):
    """A labelled recording: every reading during it gets the session's label."""

    __tablename__ = "collection_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    fruit: Mapped[str] = mapped_column(String(32))
    label: Mapped[str] = mapped_column(String(16))
    notes: Mapped[str | None] = mapped_column(Text)
    started_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    device: Mapped[Device] = relationship()


class Reading(Base):
    __tablename__ = "readings"
    __table_args__ = (
        Index("ix_readings_device_time", "device_id", "recorded_at"),
        UniqueConstraint("device_id", "client_uid", name="uq_readings_device_client_uid"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    fruit: Mapped[str] = mapped_column(String(32))
    mq135_adc: Mapped[int] = mapped_column(Integer)
    mq4_adc: Mapped[int] = mapped_column(Integer)
    mq135_baseline_adc: Mapped[int] = mapped_column(Integer)
    mq4_baseline_adc: Mapped[int] = mapped_column(Integer)
    baseline_temperature_c: Mapped[float | None] = mapped_column(Float)
    baseline_humidity_pct: Mapped[float | None] = mapped_column(Float)
    gas_trigger: Mapped[bool] = mapped_column(Boolean)
    temperature_c: Mapped[float] = mapped_column(Float)
    humidity_pct: Mapped[float] = mapped_column(Float)
    mq135_ppm: Mapped[float] = mapped_column(Float)
    mq4_ppm: Mapped[float] = mapped_column(Float)
    uptime_s: Mapped[int | None] = mapped_column(Integer)
    client_uid: Mapped[str | None] = mapped_column(String(48))
    session_id: Mapped[int | None] = mapped_column(
        ForeignKey("collection_sessions.id", ondelete="SET NULL"), index=True
    )
    label: Mapped[str | None] = mapped_column(String(16))  # ground truth, when recording

    prediction: Mapped[Prediction | None] = relationship(
        back_populates="reading", uselist=False, cascade="all, delete-orphan"
    )
    device: Mapped[Device] = relationship()


class Prediction(Base):
    __tablename__ = "predictions"

    id: Mapped[int] = mapped_column(primary_key=True)
    reading_id: Mapped[int] = mapped_column(
        ForeignKey("readings.id", ondelete="CASCADE"), unique=True
    )
    freshness: Mapped[str] = mapped_column(String(16), index=True)  # smoothed verdict
    raw_freshness: Mapped[str] = mapped_column(String(16))  # this reading alone
    prob_fresh: Mapped[float] = mapped_column(Float)
    prob_medium: Mapped[float] = mapped_column(Float)
    prob_spoiled: Mapped[float] = mapped_column(Float)
    confidence: Mapped[float] = mapped_column(Float)
    shelf_life_days: Mapped[float] = mapped_column(Float)
    shelf_life_low: Mapped[float] = mapped_column(Float)
    shelf_life_high: Mapped[float] = mapped_column(Float)
    out_of_range: Mapped[bool] = mapped_column(Boolean, default=False)
    model_version: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    reading: Mapped[Reading] = relationship(back_populates="prediction")


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    reading_id: Mapped[int | None] = mapped_column(ForeignKey("readings.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(32))  # spoiled | medium | sensor_fault
    severity: Mapped[str] = mapped_column(String(16))  # critical | warning
    message: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    acknowledged_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )

    device: Mapped[Device] = relationship()
