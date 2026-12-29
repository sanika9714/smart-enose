"""Request and response bodies."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

Freshness = Literal["Fresh", "Medium", "Spoiled"]
Fruit = Literal["Orange", "Lemon", "Sweet lime"]
Role = Literal["admin", "viewer"]
Adc = Field(ge=0, le=4095)


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth & users ----------


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserOut(ORM):
    id: int
    email: str
    name: str
    role: Role
    is_active: bool
    is_approved: bool
    created_at: datetime


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


def _password_ok(v: str) -> str:
    if len(v.encode()) > 72:  # bcrypt's limit
        raise ValueError("Password must be at most 72 bytes")
    return v


class UserCreate(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8)
    role: Role = "viewer"

    _pw = field_validator("password")(_password_ok)


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Role | None = None
    is_active: bool | None = None
    is_approved: bool | None = None  # approve a pending self sign-up


class SignupIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8)

    _pw = field_validator("password")(_password_ok)


class SignupOut(BaseModel):
    user: UserOut
    # Present when the account can be used at once (SIGNUP_MODE=open); null while
    # it waits for an admin's approval.
    access_token: str | None = None
    token_type: str = "bearer"
    expires_in: int | None = None
    pending_approval: bool


class AuthConfigOut(BaseModel):
    signup: Literal["open", "approval", "closed"]


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)

    _pw = field_validator("new_password")(_password_ok)


# ---------- Devices ----------


class DeviceBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    location: str | None = Field(default=None, max_length=200)
    fruit: Fruit = "Orange"
    supply_v: float = Field(default=5.0, gt=0, le=12)
    adc_ref_v: float = Field(default=3.3, gt=0, le=5)
    divider_gain: float = Field(default=1.0, ge=1, le=10)


class DeviceCreate(DeviceBase):
    pass


class DeviceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    location: str | None = Field(default=None, max_length=200)
    fruit: Fruit | None = None
    supply_v: float | None = Field(default=None, gt=0, le=12)
    adc_ref_v: float | None = Field(default=None, gt=0, le=5)
    divider_gain: float | None = Field(default=None, ge=1, le=10)
    is_active: bool | None = None


class DeviceOut(ORM, DeviceBase):
    id: int
    api_key_prefix: str
    firmware_version: str | None
    is_active: bool
    last_seen_at: datetime | None
    batch_started_at: datetime | None
    online: bool = False
    created_at: datetime


class NewBatchIn(BaseModel):
    fruit: Fruit | None = None  # change the device's fruit type for the new batch


class DeviceWithKey(DeviceOut):
    api_key: str = Field(description="Shown only once. Put it in the firmware's config.h.")


# ---------- Readings & predictions ----------


class SensorInput(BaseModel):
    """Raw values as the ESP32 measures them."""

    mq135_adc: int = Adc
    mq4_adc: int = Adc
    mq135_baseline_adc: int = Field(ge=1, le=4095)
    mq4_baseline_adc: int = Field(ge=1, le=4095)
    baseline_temperature_c: float | None = Field(default=None, ge=-20, le=80)
    baseline_humidity_pct: float | None = Field(default=None, ge=0, le=100)
    gas_trigger: bool = False
    temperature_c: float = Field(ge=-20, le=80)
    humidity_pct: float = Field(ge=0, le=100)


class ReadingIn(SensorInput):
    fruit: Fruit | None = None  # defaults to the device's configured fruit
    uptime_s: int | None = Field(default=None, ge=0)
    firmware_version: str | None = Field(default=None, max_length=32)
    # Seconds between measuring and sending. Lets the device queue readings while
    # offline and upload them later with the right timestamp (max 7 days).
    age_s: int = Field(default=0, ge=0, le=7 * 24 * 3600)
    # Unique per device and reading (e.g. "<boot id>-<sequence>"). A retried upload
    # with the same id is ignored instead of stored twice.
    client_uid: str | None = Field(default=None, min_length=1, max_length=48)
    # True on the first reading after new fruit was put in (e.g. a button press on
    # the device). Same effect as POST /devices/{id}/new-batch, from this reading on.
    new_batch: bool = False


class BatchIn(BaseModel):
    readings: list[ReadingIn] = Field(min_length=1, max_length=100)


class PredictIn(SensorInput):
    fruit: Fruit = "Orange"


class VerdictOut(BaseModel):
    freshness: Freshness
    confidence: float
    probabilities: dict[str, float]
    shelf_life_days: float
    shelf_life_low: float
    shelf_life_high: float
    advice: str
    out_of_range: bool
    model_version: str


class IngestOut(BaseModel):
    """Kept small: the ESP32 parses it with a fixed-size buffer."""

    freshness: Freshness
    confidence: float
    shelf_life_days: float
    alert: bool
    recording: bool
    duplicate: bool = False  # this client_uid was already stored; nothing changed


class BatchOut(BaseModel):
    accepted: int
    duplicates: int
    latest: IngestOut  # verdict for the newest reading in the batch


class PredictionOut(ORM):
    freshness: Freshness
    raw_freshness: Freshness
    prob_fresh: float
    prob_medium: float
    prob_spoiled: float
    confidence: float
    shelf_life_days: float
    shelf_life_low: float
    shelf_life_high: float
    out_of_range: bool
    model_version: str


class ReadingOut(ORM):
    id: int
    device_id: int
    recorded_at: datetime
    fruit: str
    mq135_adc: int
    mq4_adc: int
    mq135_baseline_adc: int
    mq4_baseline_adc: int
    gas_trigger: bool
    temperature_c: float
    humidity_pct: float
    mq135_ppm: float
    mq4_ppm: float
    session_id: int | None
    label: str | None
    prediction: PredictionOut | None


class ReadingPage(BaseModel):
    total: int
    items: list[ReadingOut]


class LatestOut(BaseModel):
    device: DeviceOut
    reading: ReadingOut | None
    advice: str | None


# ---------- Alerts ----------


class AlertOut(ORM):
    id: int
    device_id: int
    device_name: str
    reading_id: int | None
    kind: str
    severity: str
    message: str
    created_at: datetime
    acknowledged_at: datetime | None


# ---------- Data collection ----------


class SessionCreate(BaseModel):
    device_id: int
    fruit: Fruit
    label: Freshness
    notes: str | None = Field(default=None, max_length=2000)


class SessionOut(ORM):
    id: int
    device_id: int
    device_name: str
    fruit: str
    label: Freshness
    notes: str | None
    started_at: datetime
    ended_at: datetime | None
    reading_count: int


# ---------- Analytics ----------


class ClassStats(BaseModel):
    count: int
    mq135_ppm: float | None
    mq4_ppm: float | None
    temperature_c: float | None
    humidity_pct: float | None


class SummaryOut(BaseModel):
    total: int
    by_class: dict[str, ClassStats]
    average_confidence: float | None


class TimeBucket(BaseModel):
    start: datetime
    fresh: int
    medium: int
    spoiled: int
    mq135_ppm: float | None
    mq4_ppm: float | None
    temperature_c: float | None
    humidity_pct: float | None


class OverviewOut(BaseModel):
    devices_total: int
    devices_online: int
    readings_today: int
    open_alerts: int
    latest: list[LatestOut]
