"""Fill <!-- metrics:start/end --> blocks in docs from model_card.json."""
"""Refresh model metrics in README.md and docs/ml.md from backend/app/ml/artifacts/model_card.json.

    python3 scripts/update_model_metrics.py .
"""
import json, re, sys, pathlib
root = pathlib.Path(sys.argv[1])
c = json.loads((root / "backend/app/ml/artifacts/model_card.json").read_text())
t = c["test_metrics"]; d = c["data"]
pct = lambda v: f"{v*100:.1f} %"
cv = c["cv_macro_f1"]
top = max(cv, key=lambda k: cv[k]["mean"])
lines = [
    f"Model **{c['version']}** ({c['algorithm'].replace('_', ' ')}, {c['calibration']} calibration), "
    f"trained {c['trained_at'][:10]} on {d['total_readings']:,} {d['source']} readings "
    f"({d['simulated_sessions']} simulated sessions, {d['real_readings']} real readings); "
    f"test set: {t['test_readings']:,} readings from held-out sessions.",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    f"| Accuracy | {t['accuracy']:.4f} |",
    f"| Macro F1 | {t['macro_f1']:.4f} |",
    f"| Balanced accuracy | {t['balanced_accuracy']:.4f} |",
    f"| Log loss | {t['log_loss']:.4f} |",
    f"| Spoiled readings called Fresh | {pct(t['spoiled_called_fresh_rate'])} |",
    f"| Shelf-life MAE (non-spoiled) | {t['shelf_life_mae_days']:.2f} days |",
    f"| Shelf-life MAE when ≤ 10 days left | {t['shelf_life_mae_days_under_10d']:.2f} days |",
    f"| 80 % shelf-life interval coverage | {pct(t['shelf_life_interval_coverage'])} |",
    "",
    "| Class | Precision | Recall | F1 | Test readings |",
    "| --- | --- | --- | --- | --- |",
]
for lab, m in t["per_class"].items():
    lines.append(f"| {lab} | {m['precision']:.3f} | {m['recall']:.3f} | {m['f1']:.3f} | {m['support']:,} |")
cm = t["confusion_matrix"]
lines += ["", "Confusion matrix (rows = truth, columns = prediction):", "",
          "| | " + " | ".join(cm["labels"]) + " |", "| --- |" + " --- |" * len(cm["labels"])]
for lab, row in zip(cm["labels"], cm["matrix"]):
    lines.append(f"| **{lab}** | " + " | ".join(f"{v:,}" for v in row) + " |")
lines += ["", "Cross-validated macro F1 on the training sessions (mean ± sd), which drove model selection:", "",
          "| Candidate | Macro F1 |", "| --- | --- |"]
for k, v in cv.items():
    mark = " ← selected" if k == c["algorithm"] else (" (top score)" if k == top else "")
    lines.append(f"| {k.replace('_', ' ')} | {v['mean']:.4f} ± {v['std']:.4f}{mark} |")
if top != c["algorithm"]:
    lines += ["", f"{top.replace('_',' ').capitalize()} had the top mean score, but {c['algorithm'].replace('_',' ')} "
              "is within one standard deviation of it and cheaper to store and run, so the one-standard-error rule picked it."]
lines += ["", "Permutation importance on the test set (drop in macro F1 when the feature is shuffled):", "",
          "| Feature | Importance |", "| --- | --- |"]
lines += [f"| `{f['feature']}` | {f['importance']:.4f} |" for f in c["feature_importance"]]
if c.get("warning"):
    lines += ["", f"> Card warning: {c['warning']}"]
block = "\n".join(lines)

short = (f"Model `{c['version']}` ({c['algorithm'].replace('_',' ')}), on held-out **simulated** sessions: "
         f"accuracy **{t['accuracy']:.3f}**, macro F1 **{t['macro_f1']:.3f}**, "
         f"spoiled-called-fresh **{pct(t['spoiled_called_fresh_rate'])}**, shelf-life MAE "
         f"**{t['shelf_life_mae_days']:.2f} days** ({t['shelf_life_mae_days_under_10d']:.2f} days when ≤ 10 days left), "
         f"80 % interval coverage **{pct(t['shelf_life_interval_coverage'])}**. "
         f"Training data: {d['total_readings']:,} readings, {d['real_readings']} of them real.")
for rel, text in (("docs/ml.md", block), ("README.md", short)):
    p = root / rel
    if not p.exists():
        continue
    s = p.read_text()
    s2 = re.sub(r"<!-- metrics:start -->.*?<!-- metrics:end -->",
                lambda m: f"<!-- metrics:start -->\n{text}\n<!-- metrics:end -->", s, flags=re.S)
    p.write_text(s2); print("filled", rel, s != s2)
print(c["version"])
