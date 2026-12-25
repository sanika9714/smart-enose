# Machine learning

The model turns one reading of the E-Nose (two MQ gas sensors, a DHT11 and a
digital gas trigger) into:

* a **freshness class**, Fresh / Medium / Spoiled, with calibrated probabilities;
* an estimate of **remaining shelf life** in days with an 80 % range;
* an **out-of-range** flag when the input is unlike anything seen in training.

Code: `backend/app/ml/features.py` (features, shared by training and serving),
`backend/app/ml/predictor.py` (loading and scoring), `backend/app/services/inference.py`
(trend lookup and smoothing in the API), `backend/training/simulate.py` (simulator),
`backend/training/train.py` (training and evaluation). The shipped model is
`backend/app/ml/artifacts/model.joblib` with a readable card in `model_card.json`
(also served at `GET /api/v1/model` and shown on the dashboard's Model page).

> **Honest limits first.** There is no labelled data from real fruit yet, so the
> model is trained **only on simulated data**. Every metric below measures how
> well the model recovers the simulator's own labels on simulated sessions it has
> not seen. It says nothing about accuracy on real oranges. Treat verdicts as
> indicative until the model has been retrained on recordings from your device
> (see [Retraining with real data](#6-retraining-with-real-data)).

## 1. Simulator (`training/simulate.py`)

Each simulated *session* is one batch of fruit in the chamber, observed from the
moment the device boots (clean-air baseline) until well after it spoils. Rows
have exactly the fields the ESP32 sends, so the same feature code runs on them.

**Spoilage progress** `P` goes from 0 (just harvested) to 1 (end of shelf life).
It grows at `rate(T) = Q10^((T − 25)/10) / shelf_life_25C` per day, with:

| Fruit | Shelf life at 25 °C (mean ± sd) | Aroma strength |
| --- | --- | --- |
| Orange | 10 ± 2 days | 1.0 |
| Lemon | 14 ± 2.5 days | 1.3 |
| Sweet lime | 9 ± 2 days | 0.8 |

`Q10` is drawn from 2–3 per session. Storage is refrigerated (4–10 °C, 25 % of
sessions), room/market (18–32 °C, 55 %) or hot (32–40 °C, 20 %), with a daily
±2 °C swing. Fruit arrives at different ages (`P0` 0–0.45) and in different
amounts (log-normal "mass" factor).

**Headspace gases** (each scaled by the mass factor; "heat" = `2^((T−20)/10)`):

| Gas | Behaviour |
| --- | --- |
| Citrus aroma (limonene/esters) | Strong when fresh, fades as `1 − 0.8·P` |
| Respiration CO2 | Rises with temperature and `1 + 0.8·P` |
| Ethanol / acetaldehyde (fermentation) | Logistic rise centred at `P = 0.85` |
| Amines / NH3 (microbial) | Logistic rise centred at `P = 1.15` |
| Methane | Logistic rise centred at `P = 1.10` |

**Sensors**: MQ-135 responds to CO2, ethanol, aroma and amines; MQ-4 mainly to
methane with some ethanol and CO2 cross-sensitivity (log-additive responses).
Each session draws its own load resistor (1 kΩ or 10 kΩ), `R0` per sensor,
unit-to-unit sensitivity (±15 %), slow drift (~1 % log-ratio per day), noise,
an imperfect temperature/humidity response, a 12-bit ADC with noise, a
potentiometer-set D0 trigger threshold, and DHT11 1 °C / 1 %RH resolution.

**Labels**: Fresh if `P < 0.55`, Medium if `0.55 ≤ P < 1`, Spoiled if `P ≥ 1`.
**Shelf life** = days until `P` reaches 1 at the session's storage temperature.

## 2. Features (`app/ml/features.py`)

The device sends raw ADC counts. For an MQ module, `V = Vc·RL/(RL + Rs)`, so the
resistance ratio against the clean-air baseline is

```
Rs/R0 = ((Vc − V)/V) / ((Vc − V0)/V0)
```

`RL` cancels, so no per-board resistor value is needed. `Vc` (supply), the ADC
reference and any voltage-divider gain come from the device's settings. The ratio
is corrected for temperature and humidity with the datasheet curve (at the
reading's conditions relative to the baseline's).

| Feature | Meaning |
| --- | --- |
| `log_ratio_mq135`, `log_ratio_mq4` | log of the compensated `Rs/R0` (falls as gas rises) |
| `log_ratio_diff` | difference of the two, a gas "fingerprint" independent of overall level |
| `gas_trigger` | the module's D0 threshold output |
| `temperature_c`, `humidity_pct`, `abs_humidity_gm3` | conditions (absolute humidity by the Magnus formula) |
| `fruit_lemon`, `fruit_sweet_lime` | one-hot fruit (Orange is the reference) |
| `trend_mq135_per_day`, `trend_mq4_per_day` | change per day of each log ratio versus the reading from the **same device and fruit** closest to 24 h earlier (within 12–36 h). Spoiling fruit emits steadily more gas, and the difference cancels much of the unit-to-unit and fruit-amount variation in absolute levels. Missing (NaN) when there is no such reading, e.g. in the first 12 h; gradient boosting handles missing values natively. |

In training the trend partner comes from earlier rows of the same session
(`build_features_with_history`, `find_past_index`); in the API from the database
(`past_for` in `services/inference.py`). The display-only ppm estimates
(`estimated_ppm`, datasheet power laws) are **not** model inputs.

## 3. Evaluation design

* **Grouped hold-out**: 20 % of *sessions* (not readings) are held out as the
  test set (`GroupShuffleSplit`). Readings from one batch of fruit on one sensor
  board are strongly correlated; splitting by reading would leak and overstate
  accuracy. Splitting by session measures performance on unseen fruit and
  unseen boards.
* **Model comparison**: stratified **group** 5-fold cross-validation
  (`StratifiedGroupKFold`) on the training sessions, scored by macro F1.
* **Candidates**: logistic regression (constant imputation + missing indicators
  for the trend features, then scaling), random forest (300 trees), histogram
  gradient boosting (400 iterations). All use balanced class weights.
* **Model selection, one-standard-error rule**: take the top mean CV score, and
  among the models whose mean is within one standard deviation of it, pick the
  cheapest to store and run (order: logistic regression → gradient boosting →
  random forest). A near-tie therefore goes to the simpler, smaller model.
* **Calibration**: the chosen classifier is wrapped in `CalibratedClassifierCV`
  (isotonic, using the same grouped folds), so "80 % confident" means roughly
  80 % right on simulated data.
* **Shelf life**: three gradient-boosting regressors with quantile loss at the
  10th, 50th and 90th percentiles give a median and an 80 % interval.
* **Safety metric**: `spoiled_called_fresh_rate`, the share of truly Spoiled
  readings called Fresh, the worst mistake for a food-safety device.
* **Out of range**: the card stores each feature's 0.1–99.9 percentile range in
  training; readings outside it are flagged `out_of_range`.
* After reporting held-out metrics, everything is **refit on all sessions** and
  saved. The model version is the training date plus a hash of the training data
  and the chosen algorithm.

## 4. Current metrics

Read from `backend/app/ml/artifacts/model_card.json`. All numbers are on
**held-out simulated sessions**.

<!-- metrics:start -->
Model **2026.12.25-321e89f8** (hist gradient boosting, isotonic, stratified group 5-fold calibration), trained 2026-12-25 on 37,301 simulated readings (800 simulated sessions, 0 real readings); test set: 7,368 readings from held-out sessions.

| Metric | Value |
| --- | --- |
| Accuracy | 0.8275 |
| Macro F1 | 0.8323 |
| Balanced accuracy | 0.8368 |
| Log loss | 0.4092 |
| Spoiled readings called Fresh | 0.4 % |
| Shelf-life MAE (non-spoiled) | 3.52 days |
| Shelf-life MAE when ≤ 10 days left | 1.24 days |
| 80 % shelf-life interval coverage | 79.9 % |

| Class | Precision | Recall | F1 | Test readings |
| --- | --- | --- | --- | --- |
| Fresh | 0.840 | 0.892 | 0.865 | 1,971 |
| Medium | 0.806 | 0.757 | 0.781 | 2,964 |
| Spoiled | 0.841 | 0.861 | 0.851 | 2,433 |

Confusion matrix (rows = truth, columns = prediction):

| | Fresh | Medium | Spoiled |
| --- | --- | --- | --- |
| **Fresh** | 1,759 | 212 | 0 |
| **Medium** | 325 | 2,243 | 396 |
| **Spoiled** | 11 | 327 | 2,095 |

Cross-validated macro F1 on the training sessions (mean ± sd), which drove model selection:

| Candidate | Macro F1 |
| --- | --- |
| logistic regression | 0.7865 ± 0.0085 |
| random forest | 0.8230 ± 0.0055 (top score) |
| hist gradient boosting | 0.8214 ± 0.0071 ← selected |

Random forest had the top mean score, but hist gradient boosting is within one standard deviation of it and cheaper to store and run, so the one-standard-error rule picked it.

Permutation importance on the test set (drop in macro F1 when the feature is shuffled):

| Feature | Importance |
| --- | --- |
| `log_ratio_mq4` | 0.3730 |
| `log_ratio_mq135` | 0.1258 |
| `temperature_c` | 0.0559 |
| `trend_mq4_per_day` | 0.0444 |
| `log_ratio_diff` | 0.0332 |
| `trend_mq135_per_day` | 0.0322 |
| `gas_trigger` | 0.0032 |
| `fruit_lemon` | 0.0012 |
| `abs_humidity_gm3` | -0.0001 |
| `fruit_sweet_lime` | -0.0005 |
| `humidity_pct` | -0.0036 |

> Card warning: Trained only on simulated data. Accuracy on real fruit is unknown until labelled device recordings are added (Data Collection page).
<!-- metrics:end -->

**Effect of the trend features.** The previous model, without the two trend
features, scored accuracy 0.7953 and macro F1 0.8017 on the same held-out
sessions. A separate check on 400 newly simulated sessions (run when the trend
features were added; not stored in the card) gave accuracy 0.826 with a day of
history and 0.809 within the first 12 h, when no trend is available yet.

## 5. Serving

For every stored reading, `score_reading`:

1. collects up to `SMOOTHING_WINDOW − 1` (default 4) earlier readings of the
   device measured within `SMOOTHING_MAX_AGE_S` (default 120 s) **before** it
   (a late, queued upload never borrows readings measured after it);
2. finds each one's trend partner ~24 h earlier and builds features;
3. predicts class probabilities and shelf-life quantiles for all of them;
4. averages the probabilities (noise smoothing). The verdict is the most
   probable class; shelf life is the mean of the readings' quantiles, and 0 when
   Spoiled.

Both the smoothed verdict (`freshness`) and the single-reading verdict
(`raw_freshness`) are stored. `POST /api/v1/predict` scores values without
storing them (no smoothing, no trend).

The model is pickled with scikit-learn **1.10.0**, pinned in `pyproject.toml`.
Upgrading scikit-learn means retraining. Set `OMP_NUM_THREADS=1` in production
(the Docker image and CI do): for single-reading predictions, OpenMP thread
start-up dominates (≈1.2 s vs ≈0.05 s per ingest measured on an 8-core laptop).

## 6. Retraining with real data

The data-collection loop:

1. **Record**: on the dashboard's Data Collection page (or `POST /api/v1/sessions`)
   start a session for a device with the fruit and the **true** label (judge the
   fruit by eye, smell and firmness, or by days since purchase under known
   storage). Every reading measured while it runs is stored with that label;
   readings uploaded later from the device's offline queue still join the session
   that was running when they were measured. Stop the session when the fruit's
   state changes and start a new one with the new label. Record many batches,
   several devices if you can, and all three classes.
2. **Export**: the Data Collection page's export button (or
   `GET /api/v1/readings/export.csv?labelled=true`); save the file under
   `backend/exports/` (git-ignored). Columns are the
   ones `train.py` reads; `freshness` is the ground-truth label and
   `shelf_life_days` is blank (unknown for real fruit, so those rows train the
   classifier only).
3. **Train**:

   ```bash
   cd backend
   python -m training.train --real exports/*.csv
   ```

   Real readings are weighted 5× a simulated one (`REAL_WEIGHT`), grouped by
   their collection session for the splits, and get trend features from earlier
   readings of the same session.
4. **Review** the printed CV and held-out scores and the new `model_card.json`
   (`data.real_readings` > 0, `data.source` = "simulated + real", and the
   simulated-data warning is gone). Commit `model.joblib` + `model_card.json`
   and deploy; the API logs the loaded model version at startup.

Held-out metrics only describe real fruit once the **held-out sessions include
real ones**, so collect enough sessions (dozens, not a handful) before trusting
them. Ideally evaluate on sessions recorded on a different day or device.

## 7. Limitations

* **Simulated training data.** The simulator encodes plausible physics and
  chemistry but its constants are assumptions, not measurements. Real sensors,
  chambers and fruit will differ.
* **Cheap sensors.** MQ-135 and MQ-4 are broad, cross-sensitive metal-oxide
  sensors with drift and a long warm-up; they are not calibrated gas analysers.
  The ppm values on the dashboard are rough datasheet estimates for display.
* **Medium is the hardest class**: it sits between the other two and is most
  often confused with both (see the confusion matrix).
* **Shelf life** depends on future storage conditions the model cannot see; the
  80 % interval reflects that spread on simulated data only.
* **Trend features** need a reading from 12–36 h earlier on the same device; for
  a newly placed batch they are missing and the model relies on absolute levels.
  Swapping in a new batch of the same fruit without a gap can make the first
  day's trend misleading.
* **One reading ≠ one fruit.** The chamber smells the whole batch; one rotten
  orange among fresh ones shifts the verdict for all of them.
* **ADC saturation.** Heavily spoiled simulated fruit can drive the MQ-135 to
  the 4095 rail, which also raises a `sensor_fault` alert.
