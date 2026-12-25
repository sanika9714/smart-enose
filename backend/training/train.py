"""Train, evaluate and export the freshness and shelf-life models.

    python -m training.train                       # simulated data only
    python -m training.train --real exports/*.csv  # add labelled device data

Steps
-----
1. Build features with ``app.ml.features`` (same code as serving), including the
   trend versus a reading about a day earlier in the same session.
2. Hold out 20 % of *sessions* as a test set. Readings from one batch of fruit
   are strongly correlated, so splitting by reading would leak and overstate
   accuracy; splitting by session measures performance on unseen fruit and
   unseen sensor boards.
3. Compare candidate classifiers with stratified group 5-fold CV (macro F1).
4. Calibrate the winner's probabilities (isotonic, grouped folds).
5. Fit quantile gradient-boosting regressors for shelf life (10th/50th/90th
   percentile) so the API can report a range, not just a number.
6. Report held-out metrics, then refit everything on all data and write
   ``app/ml/artifacts/model.joblib`` plus a human-readable ``model_card.json``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import platform
from datetime import UTC, datetime
from pathlib import Path

import joblib
import numpy as np
import sklearn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import (
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
    RandomForestClassifier,
)
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    confusion_matrix,
    f1_score,
    log_loss,
    mean_absolute_error,
    precision_recall_fscore_support,
)
from sklearn.model_selection import GroupShuffleSplit, StratifiedGroupKFold, cross_val_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from app.ml.features import FEATURE_NAMES, build_features_with_history
from training.simulate import LABELS, simulate, to_columns

ARTIFACT_DIR = Path(__file__).resolve().parent.parent / "app" / "ml" / "artifacts"
SEED = 42
REAL_WEIGHT = 5.0  # a real labelled reading counts as much as 5 simulated ones


# Cheapest first: on a near-tie the simpler, smaller, faster model wins.
COST_ORDER = ["logistic_regression", "hist_gradient_boosting", "random_forest"]


def candidates() -> dict:
    """Candidate classifiers. Each asks for ``sample_weight`` via metadata routing,
    so real readings are up-weighted inside pipelines and calibration folds too."""
    return {
        "logistic_regression": make_pipeline(
            # Trend features are missing early in a session; trees handle NaN natively.
            SimpleImputer(strategy="constant", fill_value=0.0, add_indicator=True),
            StandardScaler(),
            LogisticRegression(max_iter=3000, class_weight="balanced").set_fit_request(
                sample_weight=True
            ),
        ),
        "random_forest": RandomForestClassifier(
            n_estimators=300,
            min_samples_leaf=3,
            class_weight="balanced",
            n_jobs=-1,
            random_state=SEED,
        ).set_fit_request(sample_weight=True),
        "hist_gradient_boosting": HistGradientBoostingClassifier(
            max_iter=400,
            learning_rate=0.06,
            max_leaf_nodes=31,
            l2_regularization=1.0,
            class_weight="balanced",
            random_state=SEED,
        ).set_fit_request(sample_weight=True),
    }


def shelf_model(quantile: float) -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        loss="quantile",
        quantile=quantile,
        max_iter=400,
        learning_rate=0.06,
        random_state=SEED,
    )


def load_real(paths: list[Path]) -> dict[str, np.ndarray] | None:
    rows: list[dict] = []
    for p in paths:
        with p.open() as f:
            for r in csv.DictReader(f):
                if r.get("freshness") in LABELS:
                    rows.append(r)
    if not rows:
        return None
    num = [
        "mq135_adc",
        "mq4_adc",
        "mq135_baseline_adc",
        "mq4_baseline_adc",
        "gas_trigger",
        "temperature_c",
        "humidity_pct",
    ]
    cols = {k: np.array([float(r[k]) for r in rows]) for k in num}
    # Baseline conditions are optional; fall back to the reading's own conditions.
    for opt, fallback in (
        ("baseline_temperature_c", "temperature_c"),
        ("baseline_humidity_pct", "humidity_pct"),
    ):
        cols[opt] = np.array([float(r.get(opt) or r[fallback]) for r in rows])
    cols["fruit"] = np.array([r.get("fruit") or "Orange" for r in rows])
    cols["freshness"] = np.array([r["freshness"] for r in rows])
    cols["shelf_life_days"] = np.array(
        [float(r["shelf_life_days"]) if r.get("shelf_life_days") else np.nan for r in rows]
    )
    cols["session_id"] = np.array([f"real-{r.get('session_id', 'unknown')}" for r in rows])
    stamps = [datetime.fromisoformat(r["recorded_at"]) for r in rows]
    t0 = min(stamps)
    cols["hours"] = np.array([(t - t0).total_seconds() / 3600 for t in stamps])
    return cols


def prepare(sessions: int, real_paths: list[Path]):
    sim = to_columns(simulate(sessions, SEED))
    X = build_features_with_history(sim, sim["hours"], sim["session_id"])
    y = sim["freshness"].astype(str)
    shelf = sim["shelf_life_days"].astype(float)
    groups = np.array([f"sim-{s}" for s in sim["session_id"]])
    weight = np.ones(len(y))
    n_real = 0
    real = load_real(real_paths)
    if real is not None:
        n_real = len(real["freshness"])
        X = np.vstack([X, build_features_with_history(real, real["hours"], real["session_id"])])
        y = np.concatenate([y, real["freshness"]])
        shelf = np.concatenate([shelf, real["shelf_life_days"]])
        groups = np.concatenate([groups, real["session_id"]])
        weight = np.concatenate([weight, np.full(n_real, REAL_WEIGHT)])
    return X, y, shelf, groups, weight, n_real


def fit_classifier(base, X, y, groups, weight):
    folds = list(
        StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED).split(X, y, groups)
    )
    clf = CalibratedClassifierCV(base, method="isotonic", cv=folds)
    clf.fit(X, y, sample_weight=weight)
    return clf


def fit_shelf(X, shelf, weight):
    known = ~np.isnan(shelf)
    return {
        q: shelf_model(q).fit(X[known], shelf[known], sample_weight=weight[known])
        for q in (0.1, 0.5, 0.9)
    }


def evaluate(clf, shelf_models, X, y, shelf) -> dict:
    proba = clf.predict_proba(X)
    pred = clf.classes_[proba.argmax(1)]
    labels = LABELS
    cm = confusion_matrix(y, pred, labels=labels)
    p, r, f, s = precision_recall_fscore_support(
        y, pred, labels=labels, average=None, zero_division=0
    )
    # Worst case for a food-safety device: calling spoiled fruit "Fresh".
    spoiled = y == "Spoiled"
    severe = float(np.mean(pred[spoiled] == "Fresh")) if spoiled.any() else 0.0

    known = (~np.isnan(shelf)) & (y != "Spoiled")
    med = np.clip(shelf_models[0.5].predict(X[known]), 0, None)
    lo = np.clip(shelf_models[0.1].predict(X[known]), 0, None)
    hi = np.clip(shelf_models[0.9].predict(X[known]), 0, None)
    return {
        "accuracy": round(accuracy_score(y, pred), 4),
        "macro_f1": round(f1_score(y, pred, average="macro"), 4),
        "balanced_accuracy": round(balanced_accuracy_score(y, pred), 4),
        "log_loss": round(log_loss(y, proba, labels=clf.classes_), 4),
        "spoiled_called_fresh_rate": round(severe, 4),
        "per_class": {
            lab: {
                "precision": round(float(p[i]), 4),
                "recall": round(float(r[i]), 4),
                "f1": round(float(f[i]), 4),
                "support": int(s[i]),
            }
            for i, lab in enumerate(labels)
        },
        "confusion_matrix": {"labels": labels, "matrix": cm.tolist()},
        "shelf_life_mae_days": round(float(mean_absolute_error(shelf[known], med)), 3),
        "shelf_life_mae_days_under_10d": round(
            float(mean_absolute_error(shelf[known][short], med[short])), 3
        )
        if (short := shelf[known] <= 10).any()
        else None,
        "shelf_life_interval_coverage": round(
            float(np.mean((shelf[known] >= lo) & (shelf[known] <= hi))), 3
        ),
        "test_readings": len(y),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Train the E-Nose freshness models")
    ap.add_argument("--sessions", type=int, default=800, help="simulated sessions")
    ap.add_argument("--real", type=Path, nargs="*", default=[], help="labelled device CSVs")
    ap.add_argument("--out", type=Path, default=ARTIFACT_DIR)
    a = ap.parse_args()
    sklearn.set_config(enable_metadata_routing=True)

    X, y, shelf, groups, weight, n_real = prepare(a.sessions, a.real)
    print(f"Data: {len(y)} readings, {len(set(groups))} sessions ({n_real} real readings)")

    tr, te = next(
        GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=SEED).split(X, y, groups)
    )
    cv = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
    cv_scores = {}
    for name, model in candidates().items():
        scores = cross_val_score(
            model,
            X[tr],
            y[tr],
            cv=cv,
            scoring="f1_macro",
            n_jobs=-1,
            params={"sample_weight": weight[tr], "groups": groups[tr]},
        )
        cv_scores[name] = {
            "mean": round(float(scores.mean()), 4),
            "std": round(float(scores.std()), 4),
        }
        print(f"  CV macro-F1 {name:24s} {scores.mean():.4f} ± {scores.std():.4f}")
    # One-standard-error rule: of the models within one SD of the top score,
    # take the cheapest one to store and run.
    top = max(cv_scores, key=lambda k: cv_scores[k]["mean"])
    floor = cv_scores[top]["mean"] - cv_scores[top]["std"]
    best = next(n for n in COST_ORDER if cv_scores[n]["mean"] >= floor)
    print(f"Selected: {best} (top CV score: {top})")

    clf = fit_classifier(candidates()[best], X[tr], y[tr], groups[tr], weight[tr])
    shelf_models = fit_shelf(X[tr], shelf[tr], weight[tr])
    test = evaluate(clf, shelf_models, X[te], y[te], shelf[te])
    imp = permutation_importance(
        clf, X[te], y[te], scoring="f1_macro", n_repeats=5, random_state=SEED, n_jobs=-1
    )
    importance = sorted(
        (
            {"feature": n, "importance": round(float(m), 4)}
            for n, m in zip(FEATURE_NAMES, imp.importances_mean, strict=True)
        ),
        key=lambda d: -d["importance"],
    )
    print(
        f"Held-out test: accuracy {test['accuracy']}, macro-F1 {test['macro_f1']}, "
        f"spoiled→fresh {test['spoiled_called_fresh_rate']}, "
        f"shelf MAE {test['shelf_life_mae_days']} d "
        f"({test['shelf_life_mae_days_under_10d']} d when <=10 d left), "
        f"80% interval coverage {test['shelf_life_interval_coverage']}"
    )

    # Final model: same recipe, refit on every session.
    final_clf = fit_classifier(candidates()[best], X, y, groups, weight)
    final_shelf = fit_shelf(X, shelf, weight)

    digest = hashlib.sha256(X.tobytes() + y.astype("U").tobytes() + best.encode()).hexdigest()[:8]
    now = datetime.now(UTC)
    version = f"{now:%Y.%m.%d}-{digest}"
    card = {
        "version": version,
        "trained_at": now.isoformat(timespec="seconds"),
        "algorithm": best,
        "calibration": "isotonic, stratified group 5-fold",
        "data": {
            "source": "simulated + real" if n_real else "simulated",
            "simulated_sessions": a.sessions,
            "real_readings": n_real,
            "total_readings": int(len(y)),
            "class_counts": {lab: int(np.sum(y == lab)) for lab in LABELS},
        },
        "features": FEATURE_NAMES,
        # Readings outside the central 99.8 % of training data are flagged by the API.
        "feature_ranges": {
            n: [round(float(lo), 4), round(float(hi), 4)]
            for n, lo, hi in zip(
                FEATURE_NAMES,
                np.nanpercentile(X, 0.1, axis=0),
                np.nanpercentile(X, 99.9, axis=0),
                strict=True,
            )
        },
        "labels": LABELS,
        "cv_macro_f1": cv_scores,
        "test_metrics": test,
        "feature_importance": importance,
        "environment": {
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "numpy": np.__version__,
        },
        "warning": None
        if n_real
        else (
            "Trained only on simulated data. Accuracy on real fruit is unknown until labelled "
            "device recordings are added (Data Collection page)."
        ),
    }
    a.out.mkdir(parents=True, exist_ok=True)
    # Write to temp files and rename, so a running API never loads a half-written model.
    tmp_model, tmp_card = a.out / "model.joblib.tmp", a.out / "model_card.json.tmp"
    joblib.dump(
        {"classifier": final_clf, "shelf": final_shelf, "card": card}, tmp_model, compress=3
    )
    tmp_card.write_text(json.dumps(card, indent=2) + "\n")
    os.replace(tmp_model, a.out / "model.joblib")
    os.replace(tmp_card, a.out / "model_card.json")
    print(f"Saved model {version} to {a.out}")


if __name__ == "__main__":
    main()
