import numpy as np
import pytest

from app.ml.features import (
    FEATURE_NAMES,
    absolute_humidity,
    build_features,
    env_correction,
    rs_ratio,
)


def test_ratio_is_one_in_clean_air():
    assert rs_ratio(1500, 1500) == pytest.approx(1.0)


def test_more_gas_lowers_rs_ratio():
    # Higher output voltage = lower sensor resistance = more gas.
    assert rs_ratio(2500, 1500) < 1.0 < rs_ratio(800, 1500)


def test_extreme_adc_values_stay_finite():
    assert np.isfinite(rs_ratio([0, 4095], [1, 4095])).all()


def test_env_correction_is_about_one_at_reference():
    assert env_correction(20, 33) == pytest.approx(1.0, abs=0.02)


def test_absolute_humidity_reference_value():
    # 25 °C at 50 %RH holds about 11.5 g/m³.
    assert absolute_humidity(25, 50) == pytest.approx(11.5, abs=0.2)


def test_build_features_shape_and_fruit_encoding():
    raw = {
        "mq135_adc": [1500, 2000],
        "mq4_adc": [1400, 1400],
        "mq135_baseline_adc": [1500, 1500],
        "mq4_baseline_adc": [1400, 1400],
        "gas_trigger": [0, 1],
        "temperature_c": [25, 25],
        "humidity_pct": [50, 50],
        "fruit": ["Orange", "Lemon"],
    }
    X = build_features(raw)
    assert X.shape == (2, len(FEATURE_NAMES))
    col = {n: i for i, n in enumerate(FEATURE_NAMES)}
    assert X[0, col["log_ratio_mq135"]] == pytest.approx(0.0)
    assert X[1, col["log_ratio_mq135"]] < 0
    assert X[:, col["fruit_lemon"]].tolist() == [0, 1]
    assert X[:, col["gas_trigger"]].tolist() == [0, 1]


def test_single_reading_gives_one_row():
    raw = {
        "mq135_adc": 1500,
        "mq4_adc": 1400,
        "mq135_baseline_adc": 1500,
        "mq4_baseline_adc": 1400,
        "gas_trigger": False,
        "temperature_c": 25,
        "humidity_pct": 50,
    }
    assert build_features(raw).shape == (1, len(FEATURE_NAMES))
