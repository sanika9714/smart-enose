"""Trend features: the API finds the same 'about a day earlier' reading as training."""

import numpy as np
from sqlalchemy import select

from app.db import SessionLocal
from app.ml.features import FEATURE_NAMES, build_features, find_past_index
from app.models import Reading
from app.services.inference import past_for
from tests.conftest import payload

API = "/api/v1"


def _latest_past():
    with SessionLocal() as db:
        latest = db.scalar(select(Reading).order_by(Reading.recorded_at.desc()).limit(1))
        return past_for(db, latest)


def test_past_reading_found_about_a_day_earlier(client, device, sim_rows):
    for age_h in (30, 23, 6):
        body = payload(sim_rows["fresh"]) | {"age_s": age_h * 3600}
        client.post(f"{API}/ingest", json=body, headers=device["headers"])
    client.post(f"{API}/ingest", json=payload(sim_rows["spoiled"]), headers=device["headers"])
    past = _latest_past()
    assert past is not None
    assert 22.9 < past[1] < 23.1  # the 23 h reading is closest to 24 h


def test_no_trend_without_old_enough_history(client, device, sim_rows):
    for age_h in (6, 40):  # too recent / too old
        body = payload(sim_rows["fresh"]) | {"age_s": age_h * 3600}
        client.post(f"{API}/ingest", json=body, headers=device["headers"])
    client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
    assert _latest_past() is None


def test_find_past_index_rule():
    hours = np.array([0, 6, 13, 20, 25, 30, 40, 50, 70])
    assert find_past_index(hours).tolist() == [-1, -1, 0, 0, 0, 1, 2, 4, 7]


def test_rising_gas_gives_negative_trend(sim_rows):
    now, then = sim_rows["spoiled"], sim_rows["fresh"]
    X = build_features(now, past_raw=then, hours_since_past=24)
    trend135 = X[0, FEATURE_NAMES.index("trend_mq135_per_day")]
    assert trend135 < 0  # more gas -> lower sensor resistance ratio
    assert np.isnan(build_features(now)[0, FEATURE_NAMES.index("trend_mq135_per_day")])
