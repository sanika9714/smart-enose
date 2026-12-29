"""Feature engineering shared by training and serving.

Training (``training/``) and the API (``app/ml/predictor.py``) both call
:func:`build_features` (training via :func:`build_features_with_history`), so the
model always sees inputs computed the same way, including the trend rule.

The device sends raw 12-bit ADC values. For an MQ sensor on a load resistor
``RL`` powered at ``Vc``, the output voltage is ``V = Vc * RL / (RL + Rs)``, so

    Rs / R0 = ((Vc - V) / V) / ((Vc - V0) / V0)

where ``V0`` is the clean-air baseline voltage captured at boot. ``RL`` cancels,
so the ratio needs no per-board resistor value. MQ sensors also drift with
temperature and humidity; the ratio is divided by the datasheet correction curve
at the reading's conditions and multiplied back at the baseline's conditions.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np

BASE_FEATURES: list[str] = [
    "log_ratio_mq135",
    "log_ratio_mq4",
    "log_ratio_diff",
    "gas_trigger",
    "temperature_c",
    "humidity_pct",
    "abs_humidity_gm3",
    "fruit_lemon",
    "fruit_sweet_lime",
]

# Change in the gas response per day versus a reading about a day earlier from the
# same device. Spoiling fruit emits steadily more gas, and the difference cancels
# much of the unit-to-unit and fruit-amount variation in absolute levels. NaN when
# no earlier reading exists (e.g. the first 12 h after setup); the model handles it.
TREND_FEATURES: list[str] = ["trend_mq135_per_day", "trend_mq4_per_day"]
TREND_TARGET_H = 24.0  # look for the reading closest to this many hours earlier...
TREND_MIN_H = 12.0  # ...but no more recent than this
TREND_MAX_H = 36.0  # ...and no older than this

FEATURE_NAMES: list[str] = BASE_FEATURES + TREND_FEATURES

# Supported fruit types; "Orange" is the reference category (both one-hot columns 0).
FRUITS: list[str] = ["Orange", "Lemon", "Sweet lime"]

RAW_FIELDS: list[str] = [
    "mq135_adc",
    "mq4_adc",
    "mq135_baseline_adc",
    "mq4_baseline_adc",
    "gas_trigger",
    "temperature_c",
    "humidity_pct",
]

ADC_MAX = 4095.0

# MQ temperature/humidity correction curve (fitted to the MQ-135 datasheet,
# normalised to ~1.0 at 20 °C / 33 %RH). Used for both sensors as an
# approximation; MQ-4's published curve has the same shape.
_CORA, _CORB, _CORC, _CORD = 0.00035, 0.02718, 1.39538, 0.0018

# Power-law fits from the datasheets: ppm = A * (Rs/R0) ** -B.
_MQ135_A, _MQ135_B = 116.6020682, 2.769034857  # CO2-equivalent / NH3 / VOC
_MQ4_A, _MQ4_B = 1012.7, 2.786  # CH4
MQ135_MAX_PPM = 1000.0  # MQ-135 datasheet range 10–1000 ppm
MQ4_MAX_PPM = 10000.0  # MQ-4 datasheet range 200–10000 ppm


@dataclass(frozen=True)
class SensorCircuit:
    """Electrical setup of the sensor board."""

    supply_v: float = 5.0  # sensor heater/circuit supply (Vc)
    adc_ref_v: float = 3.3  # ESP32 full-scale voltage at 11 dB attenuation
    divider_gain: float = 1.0  # (R1 + R2) / R2 if a divider feeds the ADC, else 1


DEFAULT_CIRCUIT = SensorCircuit()


def _as_array(x) -> np.ndarray:
    return np.asarray(x, dtype=float)


def adc_to_volts(adc, circuit: SensorCircuit = DEFAULT_CIRCUIT) -> np.ndarray:
    v = _as_array(adc) / ADC_MAX * circuit.adc_ref_v * circuit.divider_gain
    eps = 1e-3
    return np.clip(v, eps, circuit.supply_v - eps)


def rs_ratio(adc, baseline_adc, circuit: SensorCircuit = DEFAULT_CIRCUIT) -> np.ndarray:
    """Rs/R0 from the reading and the clean-air baseline (both raw ADC)."""
    v = adc_to_volts(adc, circuit)
    v0 = adc_to_volts(baseline_adc, circuit)
    vc = circuit.supply_v
    return ((vc - v) / v) / ((vc - v0) / v0)


def env_correction(temperature_c, humidity_pct) -> np.ndarray:
    t = _as_array(temperature_c)
    h = _as_array(humidity_pct)
    return _CORA * t**2 - _CORB * t + _CORC - (h - 33.0) * _CORD


def absolute_humidity(temperature_c, humidity_pct) -> np.ndarray:
    """Grams of water per m³ of air (Magnus formula)."""
    t = _as_array(temperature_c)
    rh = _as_array(humidity_pct)
    svp = 6.112 * np.exp(17.67 * t / (t + 243.5))
    return svp * rh * 2.1674 / (273.15 + t)


def compensated_ratios(raw: Mapping, circuit: SensorCircuit = DEFAULT_CIRCUIT):
    t = _as_array(raw["temperature_c"])
    h = _as_array(raw["humidity_pct"])
    t0 = _as_array(raw.get("baseline_temperature_c", t))
    h0 = _as_array(raw.get("baseline_humidity_pct", h))
    corr = env_correction(t, h) / env_correction(t0, h0)
    r135 = rs_ratio(raw["mq135_adc"], raw["mq135_baseline_adc"], circuit) / corr
    r4 = rs_ratio(raw["mq4_adc"], raw["mq4_baseline_adc"], circuit) / corr
    return np.clip(r135, 1e-3, 1e3), np.clip(r4, 1e-3, 1e3)


def estimated_ppm(raw: Mapping, circuit: SensorCircuit = DEFAULT_CIRCUIT) -> dict[str, np.ndarray]:
    """Rough gas concentrations for display. Not used as model input."""
    r135, r4 = compensated_ratios(raw, circuit)
    # Capped at the datasheets' measuring ranges: beyond them the curves are
    # extrapolation, and a saturated ADC would otherwise show absurd numbers.
    return {
        "mq135_ppm": np.minimum(_MQ135_A * r135**-_MQ135_B, MQ135_MAX_PPM),
        "mq4_ppm": np.minimum(_MQ4_A * r4**-_MQ4_B, MQ4_MAX_PPM),
    }


def build_base_features(raw: Mapping, circuit: SensorCircuit = DEFAULT_CIRCUIT) -> np.ndarray:
    """(n, len(BASE_FEATURES)) matrix from one reading per row."""
    r135, r4 = compensated_ratios(raw, circuit)
    log135, log4 = np.log(r135), np.log(r4)
    t = _as_array(raw["temperature_c"])
    h = _as_array(raw["humidity_pct"])
    fruit = np.asarray(raw.get("fruit", "Orange"))
    cols = [
        log135,
        log4,
        log135 - log4,
        _as_array(raw["gas_trigger"]).astype(float),
        t,
        h,
        absolute_humidity(t, h),
        fruit == "Lemon",
        fruit == "Sweet lime",
    ]
    cols = [_as_array(c) for c in cols]
    shape = np.broadcast(*cols).shape
    return np.column_stack([np.atleast_1d(np.broadcast_to(c, shape)) for c in cols])


def trend_columns(base: np.ndarray, past_base: np.ndarray, hours_since_past) -> np.ndarray:
    """Per-day change of the two log ratios; NaN rows where ``hours_since_past`` is NaN."""
    days = np.atleast_1d(_as_array(hours_since_past)) / 24.0
    with np.errstate(invalid="ignore", divide="ignore"):
        trend = (base[:, :2] - past_base[:, :2]) / days[:, None]
    trend[~np.isfinite(days) | (days <= 0)] = np.nan
    return trend


def build_features(
    raw: Mapping,
    circuit: SensorCircuit = DEFAULT_CIRCUIT,
    past_raw: Mapping | None = None,
    hours_since_past=None,
) -> np.ndarray:
    """Return an (n, len(FEATURE_NAMES)) matrix from raw readings.

    ``raw`` maps each name in :data:`RAW_FIELDS` (plus optional
    ``baseline_temperature_c`` / ``baseline_humidity_pct`` and ``fruit``) to a
    scalar or array. ``past_raw`` holds the earlier reading for each row (see
    :func:`find_past_index`) and ``hours_since_past`` how long before it was taken
    (NaN where there is none). Without them the trend features are NaN.
    """
    base = build_base_features(raw, circuit)
    if past_raw is None or hours_since_past is None:
        trend = np.full((len(base), len(TREND_FEATURES)), np.nan)
    else:
        trend = trend_columns(base, build_base_features(past_raw, circuit), hours_since_past)
    return np.column_stack([base, trend])


def find_past_index(hours: np.ndarray) -> np.ndarray:
    """For readings of ONE device/batch sorted by time (in hours), the index of the
    reading used for the trend (closest to TREND_TARGET_H earlier, within
    [TREND_MIN_H, TREND_MAX_H]), or -1 if there is none."""
    hours = np.asarray(hours, dtype=float)
    out = np.full(len(hours), -1)
    for i, h in enumerate(hours):
        lo = np.searchsorted(hours, h - TREND_MAX_H, side="left")
        hi = np.searchsorted(hours, h - TREND_MIN_H, side="right")
        if hi > lo:
            cand = np.arange(lo, hi)
            out[i] = cand[np.argmin(np.abs(hours[cand] - (h - TREND_TARGET_H)))]
    return out


def build_features_with_history(
    raw: Mapping, hours, groups, circuit: SensorCircuit = DEFAULT_CIRCUIT
) -> np.ndarray:
    """Training helper: features for a whole dataset, taking each row's trend from
    earlier rows of the same group (session/device). ``hours`` is any time axis in hours."""
    hours = np.asarray(hours, dtype=float)
    groups = np.asarray(groups)
    base = build_base_features(raw, circuit)
    past_idx = np.full(len(base), -1)
    for g in np.unique(groups):
        idx = np.where(groups == g)[0]
        idx = idx[np.argsort(hours[idx], kind="stable")]
        local = find_past_index(hours[idx])
        has = local >= 0
        past_idx[idx[has]] = idx[local[has]]
    has = past_idx >= 0
    dt = np.where(has, hours - hours[np.where(has, past_idx, 0)], np.nan)
    trend = trend_columns(base, base[np.where(has, past_idx, np.arange(len(base)))], dt)
    return np.column_stack([base, trend])
