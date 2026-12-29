"""Load the trained model once and turn raw readings into verdicts."""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
import sklearn
from threadpoolctl import threadpool_limits

from app.core.config import get_settings
from app.ml.features import FEATURE_NAMES, SensorCircuit, build_features, estimated_ppm

log = logging.getLogger(__name__)
LABELS = ("Fresh", "Medium", "Spoiled")
ADVICE = {
    "Fresh": "Fresh. Safe to eat or store.",
    "Medium": "Ageing. Eat soon or move it to the fridge.",
    "Spoiled": "Spoiled. Do not eat; remove it so it doesn't spoil nearby fruit.",
}


@dataclass
class Verdict:
    probabilities: dict[str, float]
    freshness: str
    confidence: float
    shelf_life_days: float
    shelf_life_low: float
    shelf_life_high: float
    out_of_range: bool


class ModelNotAvailable(RuntimeError):
    pass


class Predictor:
    def __init__(self, path: Path):
        if not path.exists():
            raise ModelNotAvailable(f"No model at {path}. Run: python -m training.train")
        bundle = joblib.load(path)
        self.classifier = bundle["classifier"]
        self.shelf = bundle["shelf"]
        self.card: dict = bundle["card"]
        if self.card["features"] != FEATURE_NAMES:
            raise ModelNotAvailable("Model was trained on different features; retrain it.")
        trained_with = self.card["environment"]["scikit_learn"]
        if trained_with != sklearn.__version__:
            log.warning(
                "Model trained with scikit-learn %s, running %s", trained_with, sklearn.__version__
            )
        ranges = self.card.get("feature_ranges", {})
        self._lo = np.array([ranges.get(n, [-np.inf, np.inf])[0] for n in FEATURE_NAMES])
        self._hi = np.array([ranges.get(n, [-np.inf, np.inf])[1] for n in FEATURE_NAMES])
        self._order = [list(self.classifier.classes_).index(lab) for lab in LABELS]

    @property
    def version(self) -> str:
        return self.card["version"]

    def predict(
        self,
        raws: Sequence[Mapping],
        circuit: SensorCircuit,
        pasts: Sequence[tuple[Mapping, float] | None] | None = None,
    ) -> list[Verdict]:
        """Score readings. ``pasts[i]`` is ``(earlier_raw, hours_before)`` for the
        trend features (see app.ml.features.find_past_index) or None."""
        cols = {k: np.array([r.get(k) for r in raws]) for k in raws[0]}
        pasts = pasts or [None] * len(raws)
        if any(p is not None for p in pasts):
            # Rows without history reuse their own values; their trend becomes NaN.
            past_rows = [p[0] if p else r for p, r in zip(pasts, raws, strict=True)]
            past_cols = {k: np.array([r.get(k) for r in past_rows]) for k in raws[0]}
            hours = np.array([p[1] if p else np.nan for p in pasts], dtype=float)
            X = build_features(cols, circuit, past_cols, hours)
        else:
            X = build_features(cols, circuit)
        # A handful of rows per request: OpenMP thread start-up would cost ~1 s per
        # call, single-threaded takes milliseconds.
        with threadpool_limits(limits=1):
            proba = self.classifier.predict_proba(X)[:, self._order]
            q = {k: np.clip(m.predict(X), 0, None) for k, m in self.shelf.items()}
        out_of_range = ((self._lo > X) | (self._hi < X)).any(axis=1)
        verdicts = []
        for i in range(len(X)):
            probs = {lab: float(p) for lab, p in zip(LABELS, proba[i], strict=True)}
            verdicts.append(
                self._verdict(probs, q[0.1][i], q[0.5][i], q[0.9][i], bool(out_of_range[i]))
            )
        return verdicts

    @staticmethod
    def _verdict(probs, low, mid, high, out_of_range) -> Verdict:
        label = max(probs, key=probs.get)
        if label == "Spoiled":
            low = mid = high = 0.0
        lo, hi = sorted((float(low), float(high)))
        return Verdict(
            probs,
            label,
            probs[label],
            round(float(mid), 1),
            round(lo, 1),
            round(max(hi, float(mid)), 1),
            out_of_range,
        )

    @staticmethod
    def combine(probabilities: Sequence[Mapping[str, float]]) -> dict[str, float]:
        """Average class probabilities over recent readings (noise smoothing)."""
        return {lab: float(np.mean([p[lab] for p in probabilities])) for lab in LABELS}

    @staticmethod
    def ppm(raw: Mapping, circuit: SensorCircuit) -> dict[str, float]:
        return {k: float(np.atleast_1d(v)[0]) for k, v in estimated_ppm(raw, circuit).items()}


@lru_cache
def get_predictor() -> Predictor:
    return Predictor(get_settings().model_path)
