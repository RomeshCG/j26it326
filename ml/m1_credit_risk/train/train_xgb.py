"""Train the M1 overdue model on real PAR data (target: age > 1 period).

Reports grouped (by center) cross-validation against baselines, then fits the
final XGBoost pipeline on all rows. Outputs are local only (artifacts/ is gitignored).

Usage (from ml/):
  python m1_credit_risk/train/train_xgb.py
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    accuracy_score, average_precision_score, brier_score_loss, confusion_matrix, f1_score,
    precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from features.schema import (  # noqa: E402
    LEAKY_COLUMNS,
    OVERDUE_TARGET,
    V2_CATEGORICAL,
    V2_FEATURES,
    V2_NUMERIC,
    add_overdue_label,
    add_v2_features,
)

DATA_DEFAULT = ROOT / "data" / "private" / "par30_clean_no_pii.csv"
MODEL_DIR = ROOT / "artifacts"
MODEL_PATH = MODEL_DIR / "overdue_xgb.joblib"
METRICS_PATH = MODEL_DIR / "metrics.json"
# Joint counts of the categorical fields; the model service averages over these for unseen values.
FREQ_PATH = MODEL_DIR / "category_freq.json"


def write_category_freq(df: pd.DataFrame) -> None:
    counts = df.groupby(V2_CATEGORICAL).size()
    rows = [[*keys, int(n)] for keys, n in counts.items()]
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    FREQ_PATH.write_text(json.dumps({"columns": V2_CATEGORICAL, "rows": rows}), encoding="utf-8")
    print(f"Category frequencies ({len(rows)} combinations) -> {FREQ_PATH}")


def build_pipeline(kind: str = "xgb") -> Pipeline:
    assert not set(V2_FEATURES) & LEAKY_COLUMNS, "leaky column in feature list"
    pre = ColumnTransformer(
        [
            ("num", StandardScaler() if kind == "lr" else "passthrough", V2_NUMERIC),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), V2_CATEGORICAL),
        ]
    )
    if kind == "lr":
        clf = LogisticRegression(max_iter=2000)
    elif kind == "dummy":
        clf = DummyClassifier(strategy="prior")
    else:
        clf = XGBClassifier(
            n_estimators=200, max_depth=4, learning_rate=0.05,
            subsample=0.9, colsample_bytree=0.9, random_state=42, n_jobs=4,
        )
    return Pipeline([("pre", pre), ("model", clf)])


def cross_validate(x: pd.DataFrame, y: pd.Series, groups: pd.Series, kind: str) -> dict:
    auc, ap, brier = [], [], []
    for tr, te in GroupKFold(5).split(x, y, groups):
        p = build_pipeline(kind).fit(x.iloc[tr], y.iloc[tr]).predict_proba(x.iloc[te])[:, 1]
        auc.append(roc_auc_score(y.iloc[te], p))
        ap.append(average_precision_score(y.iloc[te], p))
        brier.append(brier_score_loss(y.iloc[te], p))
    return {
        "auc_mean": float(np.mean(auc)), "auc_std": float(np.std(auc)),
        "pr_auc_mean": float(np.mean(ap)), "brier_mean": float(np.mean(brier)),
    }


def best_f1_threshold(y: np.ndarray, p: np.ndarray) -> float:
    grid = np.round(np.arange(0.05, 0.951, 0.01), 2)
    return float(grid[np.argmax([f1_score(y, p >= t, zero_division=0) for t in grid])])


def threshold_report(x: pd.DataFrame, y: pd.Series, groups: pd.Series, kind: str) -> dict:
    """Classification metrics at a threshold the test centres never influence.

    In each outer fold the threshold is picked (max F1) on inner out-of-fold predictions of the
    training centres only, then applied to the held-out centres. The deployable threshold is
    the max-F1 point of the pooled out-of-fold predictions.
    """
    y_arr = y.to_numpy()
    oof = np.zeros(len(y_arr))
    pred = np.zeros(len(y_arr), dtype=int)
    fold_thresholds = []
    for tr, te in GroupKFold(5).split(x, y, groups):
        inner = np.zeros(len(tr))
        for itr, ite in GroupKFold(3).split(x.iloc[tr], y.iloc[tr], groups.iloc[tr]):
            fit = build_pipeline(kind).fit(x.iloc[tr].iloc[itr], y.iloc[tr].iloc[itr])
            inner[ite] = fit.predict_proba(x.iloc[tr].iloc[ite])[:, 1]
        t = best_f1_threshold(y_arr[tr], inner)
        fold_thresholds.append(t)
        oof[te] = build_pipeline(kind).fit(x.iloc[tr], y.iloc[tr]).predict_proba(x.iloc[te])[:, 1]
        pred[te] = oof[te] >= t
    tn, fp, fn, tp = confusion_matrix(y_arr, pred).ravel()
    frac_pos, mean_pred = calibration_curve(y_arr, oof, n_bins=10, strategy="quantile")
    return {
        "threshold_per_fold": fold_thresholds,
        "deploy_threshold": best_f1_threshold(y_arr, oof),
        "accuracy": float(accuracy_score(y_arr, pred)),
        "precision": float(precision_score(y_arr, pred, zero_division=0)),
        "recall": float(recall_score(y_arr, pred, zero_division=0)),
        "f1": float(f1_score(y_arr, pred, zero_division=0)),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "calibration": {"mean_predicted": mean_pred.round(4).tolist(), "fraction_positive": frac_pos.round(4).tolist()},
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=DATA_DEFAULT)
    ap.add_argument("--freq-only", action="store_true", help="only rewrite category_freq.json, no retrain")
    args = ap.parse_args()
    if not args.data.exists():
        raise SystemExit(f"Missing data: {args.data}")

    df = add_overdue_label(add_v2_features(pd.read_csv(args.data)))
    write_category_freq(df)
    if args.freq_only:
        return
    x, y, groups = df[V2_FEATURES], df[OVERDUE_TARGET], df["center"]

    metrics = {
        "n_rows": int(len(df)),
        "positive_rate": float(y.mean()),
        "cv": "GroupKFold(5) by center",
        "baseline_prior": cross_validate(x, y, groups, "dummy"),
        "logistic_regression": cross_validate(x, y, groups, "lr"),
        "xgboost": cross_validate(x, y, groups, "xgb"),
        "classification": {
            "method": "threshold = max F1 on inner GroupKFold(3) of training centres, applied to held-out centres",
            "logistic_regression": threshold_report(x, y, groups, "lr"),
            "xgboost": threshold_report(x, y, groups, "xgb"),
        },
        "data": str(args.data),
    }
    final = build_pipeline("xgb").fit(x, y)
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(final, MODEL_PATH)
    METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print(json.dumps(metrics, indent=2))
    print(f"Model -> {MODEL_PATH}")


if __name__ == "__main__":
    main()
