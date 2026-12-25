"""Physics-informed simulator of the E-Nose chamber.

There is no real labelled data yet, so the model is trained on simulated
sessions. Each session is one batch of fruit in the chamber, observed from the
moment the device boots (clean-air baseline) until well after it spoils. The
output has exactly the fields the ESP32 sends (raw ADC values, baselines, gas
trigger, DHT11 temperature/humidity), so features are computed by the same code
path as live readings.

What is modelled
----------------
* Spoilage progress ``P`` (0 = just harvested, 1 = end of shelf life) grows at a
  rate set by fruit type and storage temperature via the Q10 rule.
* Headspace gases: citrus aroma (limonene/esters) fades as fruit ages,
  respiration CO2 rises with temperature, fermentation ethanol/acetaldehyde
  rises sharply near the end of shelf life, then amines/NH3 and methane appear
  as microbes take over.
* Sensors: MQ-135 and MQ-4 power-law responses with cross-sensitivity,
  unit-to-unit sensitivity, slow drift, noise, imperfect temperature/humidity
  behaviour, 12-bit ADC quantisation, a potentiometer-set digital trigger, and
  a DHT11's 1 °C / 1 %RH resolution.

Labels: Fresh (P < 0.55), Medium (0.55 <= P < 1), Spoiled (P >= 1). Remaining
shelf life is the days until P reaches 1 at the session's storage temperature.
"""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

import numpy as np

from app.ml.features import ADC_MAX, FRUITS, env_correction

LABELS = ["Fresh", "Medium", "Spoiled"]
MEDIUM_AT = 0.55
SPOILED_AT = 1.0

# Days of shelf life at 25 °C: (mean, sd).
SHELF_LIFE_25C = {"Orange": (10.0, 2.0), "Lemon": (14.0, 2.5), "Sweet lime": (9.0, 2.0)}
# Relative citrus-aroma strength.
AROMA = {"Orange": 1.0, "Lemon": 1.3, "Sweet lime": 0.8}

COLUMNS = [
    "session_id",
    "fruit",
    "hours",
    "mq135_adc",
    "mq4_adc",
    "mq135_baseline_adc",
    "mq4_baseline_adc",
    "baseline_temperature_c",
    "baseline_humidity_pct",
    "gas_trigger",
    "temperature_c",
    "humidity_pct",
    "progress",
    "freshness",
    "shelf_life_days",
]


def _logistic(x, centre, width):
    return 1.0 / (1.0 + np.exp(-(x - centre) / width))


def _storage(rng):
    r = rng.random()
    if r < 0.25:
        return rng.uniform(4, 10), rng.uniform(70, 92)  # refrigerated
    if r < 0.8:
        return rng.uniform(18, 32), rng.uniform(40, 80)  # room / market
    return rng.uniform(32, 40), rng.uniform(30, 70)  # hot summer storage


def simulate_session(rng: np.random.Generator, session_id: int) -> list[dict]:
    fruit = FRUITS[rng.choice(len(FRUITS), p=[0.5, 0.3, 0.2])]
    mean_l, sd_l = SHELF_LIFE_25C[fruit]
    shelf_25 = max(4.0, rng.normal(mean_l, sd_l))
    q10 = rng.uniform(2.0, 3.0)
    t_store, rh_store = _storage(rng)
    p0 = rng.uniform(0.0, 0.45)  # fruit arrives at different ages
    mass = rng.lognormal(0.0, 0.35)  # amount of fruit / chamber volume

    def rate(temp):  # spoilage progress per day
        return q10 ** ((temp - 25.0) / 10.0) / shelf_25

    # Board and sensor unit properties.
    vc, vref = 5.0, 3.3
    rl = rng.choice([1_000.0, 10_000.0])
    r0_135 = rl * rng.uniform(1.5, 5.0)
    r0_4 = rl * rng.uniform(1.5, 5.0)
    sens_135 = rng.normal(1.0, 0.15)
    sens_4 = rng.normal(1.0, 0.15)
    drift_135 = rng.normal(0.0, 0.01)  # log-ratio drift per day
    drift_4 = rng.normal(0.0, 0.01)
    trigger_margin_v = rng.uniform(0.25, 0.9)

    def volts(rs):
        return vc * rl / (rl + rs)

    def adc(v):
        return int(np.clip(round(v / vref * ADC_MAX + rng.normal(0, 6)), 0, ADC_MAX))

    # Clean-air baseline at boot (averaged by firmware, so low noise).
    t0 = t_store + rng.normal(0, 1.0)
    rh0 = np.clip(rh_store + rng.normal(0, 3), 15, 98)
    base135 = adc(volts(r0_135))
    base4 = adc(volts(r0_4))
    trigger_v = volts(r0_4) + trigger_margin_v

    # Observe until well past spoilage.
    total_days = (1.35 - p0) / rate(t_store)
    n = int(np.clip(rng.integers(25, 70), 10, 200))
    hours = np.sort(rng.uniform(0, total_days * 24, n))
    hours[0] = 0.0

    rows = []
    progress, last_h = p0, 0.0
    for h in hours:
        temp = t_store + 2.0 * np.sin(2 * np.pi * h / 24) + rng.normal(0, 0.5)
        rh = float(np.clip(rh_store + rng.normal(0, 4), 10, 99))
        progress += rate(temp) * (h - last_h) / 24.0
        last_h = h

        heat = 2.0 ** ((temp - 20.0) / 10.0)
        aroma = 80.0 * AROMA[fruit] * max(0.0, 1.0 - 0.8 * progress) * heat
        co2 = 120.0 * heat * (1.0 + 0.8 * progress)
        ethanol = 450.0 * _logistic(progress, 0.85, 0.12) * heat
        amines = 120.0 * _logistic(progress, 1.15, 0.10)
        methane = 60.0 * _logistic(progress, 1.10, 0.12)
        aroma, co2, ethanol, amines, methane = (
            g * mass for g in (aroma, co2, ethanol, amines, methane)
        )

        days = h / 24.0
        env = env_correction(temp, rh) / env_correction(t0, rh0) * np.exp(rng.normal(0, 0.02))
        log_r135 = (
            -sens_135
            * (
                0.30 * np.log1p(co2 / 400)
                + 0.55 * np.log1p(ethanol / 50)
                + 0.35 * np.log1p(aroma / 30)
                + 0.60 * np.log1p(amines / 10)
            )
            + drift_135 * days
            + rng.normal(0, 0.03)
        )
        log_r4 = (
            -sens_4
            * (
                0.60 * np.log1p(methane / 50)
                + 0.25 * np.log1p(ethanol / 80)
                + 0.05 * np.log1p(co2 / 400)
            )
            + drift_4 * days
            + rng.normal(0, 0.03)
        )

        v4 = volts(r0_4 * np.exp(log_r4) * env)
        rows.append(
            {
                "session_id": session_id,
                "fruit": fruit,
                "hours": round(float(h), 2),
                "mq135_adc": adc(volts(r0_135 * np.exp(log_r135) * env)),
                "mq4_adc": adc(v4),
                "mq135_baseline_adc": base135,
                "mq4_baseline_adc": base4,
                "baseline_temperature_c": float(round(t0)),
                "baseline_humidity_pct": float(round(rh0)),
                "gas_trigger": int(v4 > trigger_v),
                "temperature_c": float(round(temp)),  # DHT11 resolution
                "humidity_pct": float(round(rh + rng.normal(0, 2))),
                "progress": round(float(progress), 4),
                "freshness": label_for(progress),
                "shelf_life_days": round(max(0.0, (SPOILED_AT - progress) / rate(t_store)), 2),
            }
        )
    return rows


def label_for(progress: float) -> str:
    if progress >= SPOILED_AT:
        return "Spoiled"
    return "Medium" if progress >= MEDIUM_AT else "Fresh"


def simulate(n_sessions: int = 800, seed: int = 42) -> list[dict]:
    rng = np.random.default_rng(seed)
    rows: list[dict] = []
    for sid in range(n_sessions):
        rows.extend(simulate_session(rng, sid))
    return rows


def to_columns(rows: list[dict]) -> dict[str, np.ndarray]:
    return {k: np.array([r[k] for r in rows]) for k in rows[0]}


def write_csv(rows: list[dict], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--sessions", type=int, default=800)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", type=Path, default=Path("training/data/simulated.csv"))
    a = ap.parse_args()
    data = simulate(a.sessions, a.seed)
    write_csv(data, a.out)
    counts = {lab: sum(r["freshness"] == lab for r in data) for lab in LABELS}
    print(f"Wrote {len(data)} readings from {a.sessions} sessions to {a.out}: {counts}")
