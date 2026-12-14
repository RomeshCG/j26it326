"""
M3 EWS — Early Warning Distress Model Training
===============================================
Trains an Early Warning System (EWS) model to flag microfinance loan distress
(approaching PAR30 default) using an honest out-of-time split by disbursement date.

Key design:
- Out-of-time chronological split by disb_date (70% Train -> 15% Val -> 15% Test)
- Leakage ablation study dropping partial_payment_rate and term_completion_pct
- Minority class weighting (scale_pos_weight)
- Threshold optimization on Validation F1
- Model artifact export with metadata, ablation results & feature importances

Usage:
    python ml/m3_ews/train/train_model.py \
        --data ml/m3_ews/data/features/feature_matrix.csv \
        --output-dir ml/m3_ews/models \
        --model-family xgboost
"""

import argparse
import json
import math
import os
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd


FEATURE_COLS = [
    "repayment_on_time_rate_3m",
    "avg_days_late_3m",
    "consecutive_missed",
    "partial_payment_rate",
    "missed_payment_rate",
    "promise_kept_rate",
    "outstanding_principal",
    "loan_to_income_ratio",
    "days_since_last_payment",
    "group_repayment_ratio",
    "group_arrears_ratio",
    "poverty_proxy_score",
    "is_new_to_banking",
    "term_completion_pct",
]

# Leakage ablation drops features most tied to cross-sectional snapshot state
ABLATION_DROPPED_FEATURES = ["partial_payment_rate", "term_completion_pct"]
ABLATION_FEATURE_COLS = [f for f in FEATURE_COLS if f not in ABLATION_DROPPED_FEATURES]

TARGET_COL = "distress_label"


def parse_args():
    parser = argparse.ArgumentParser(description="Train M3 EWS distress model")
    parser.add_argument(
        "--data",
        default="ml/m3_ews/data/features/feature_matrix.csv",
        help="Path to feature matrix CSV",
    )
    parser.add_argument(
        "--output-dir",
        default="ml/m3_ews/models",
        help="Directory to save model artifacts",
    )
    parser.add_argument(
        "--model-family",
        choices=["xgboost", "gradient_boosting", "random_forest"],
        default="xgboost",
        help="Algorithm family (defaults to xgboost)",
    )
    return parser.parse_args()


def load_and_split_data(csv_path: str):
    """
    Loads dataset and performs an out-of-time chronological split by disb_date:
    - Earliest 70% of disbursed loans -> Train
    - Next 15% -> Validation (threshold selection)
    - Most recent 15% -> Out-of-time Test holdout
    """
    df = pd.read_csv(csv_path)
    print(f"[M3 Train] Loaded {len(df)} records from {csv_path}")

    # Verify features exist
    missing = [c for c in FEATURE_COLS if c not in df.columns]
    if missing:
        raise ValueError(f"Missing feature columns in CSV: {missing}")
    if TARGET_COL not in df.columns:
        raise ValueError(f"Missing target column '{TARGET_COL}' in CSV")

    split_info = {"strategy": "sequential_fallback"}

    if "disb_date" in df.columns:
        parsed_dates = pd.to_datetime(df["disb_date"], errors="coerce")
        valid_mask = parsed_dates.notna()
        if valid_mask.sum() >= int(len(df) * 0.8):
            df = df.loc[valid_mask].copy()
            df["_disb_dt"] = parsed_dates.loc[valid_mask]
            df = df.sort_values("_disb_dt", ascending=True).reset_index(drop=True)

            n = len(df)
            train_end = int(n * 0.70)
            val_end = int(n * 0.85)
            train_df = df.iloc[:train_end].drop(columns=["_disb_dt"]).reset_index(drop=True)
            val_df = df.iloc[train_end:val_end].drop(columns=["_disb_dt"]).reset_index(drop=True)
            test_df = df.iloc[val_end:].drop(columns=["_disb_dt"]).reset_index(drop=True)

            split_info = {
                "strategy": "out_of_time_disb_date",
                "train_start": str(df["_disb_dt"].iloc[0].date()),
                "train_end": str(df["_disb_dt"].iloc[train_end - 1].date()),
                "val_start": str(df["_disb_dt"].iloc[train_end].date()),
                "val_end": str(df["_disb_dt"].iloc[val_end - 1].date()),
                "test_start": str(df["_disb_dt"].iloc[val_end].date()),
                "test_end": str(df["_disb_dt"].iloc[-1].date()),
                "train_rows": len(train_df),
                "val_rows": len(val_df),
                "test_rows": len(test_df),
            }
            print(
                f"  [Out-of-Time Split by disb_date]\n"
                f"    Train: {split_info['train_start']} -> {split_info['train_end']} ({len(train_df)} rows)\n"
                f"    Val  : {split_info['val_start']} -> {split_info['val_end']} ({len(val_df)} rows)\n"
                f"    Test : {split_info['test_start']} -> {split_info['test_end']} ({len(test_df)} rows)"
            )
        else:
            n = len(df)
            train_end = int(n * 0.70)
            val_end = int(n * 0.85)
            train_df = df.iloc[:train_end].reset_index(drop=True)
            val_df = df.iloc[train_end:val_end].reset_index(drop=True)
            test_df = df.iloc[val_end:].reset_index(drop=True)
    else:
        n = len(df)
        train_end = int(n * 0.70)
        val_end = int(n * 0.85)
        train_df = df.iloc[:train_end].reset_index(drop=True)
        val_df = df.iloc[train_end:val_end].reset_index(drop=True)
        test_df = df.iloc[val_end:].reset_index(drop=True)

    print(f"  Train set : {len(train_df)} rows (distress: {train_df[TARGET_COL].mean():.2%})")
    print(f"  Val set   : {len(val_df)} rows (distress: {val_df[TARGET_COL].mean():.2%})")
    print(f"  Test set  : {len(test_df)} rows (distress: {test_df[TARGET_COL].mean():.2%})")

    # Save holdout test set to disk for independent evaluation
    test_out = Path(csv_path).parent / "test_cohort.csv"
    test_df.to_csv(test_out, index=False)
    print(f"  [Saved] Out-of-time test cohort written -> {test_out}")

    return train_df, val_df, test_df, split_info


def create_model(model_family: str, scale_pos_weight: float):
    """
    Initializes model with class-imbalance weighting.
    Prefers XGBoost, gracefully falls back to scikit-learn GradientBoosting.
    """
    if model_family == "xgboost":
        try:
            import xgboost as xgb
            return xgb.XGBClassifier(
                n_estimators=160,
                max_depth=4,
                learning_rate=0.04,
                scale_pos_weight=scale_pos_weight,
                subsample=0.85,
                colsample_bytree=0.85,
                random_state=42,
                eval_metric="logloss",
            )
        except ImportError:
            print("[WARN] xgboost not installed — falling back to sklearn GradientBoostingClassifier")

    if model_family == "random_forest":
        from sklearn.ensemble import RandomForestClassifier
        return RandomForestClassifier(
            n_estimators=200,
            max_depth=6,
            class_weight="balanced",
            random_state=42,
        )

    from sklearn.ensemble import GradientBoostingClassifier
    return GradientBoostingClassifier(
        n_estimators=160,
        max_depth=4,
        learning_rate=0.04,
        random_state=42,
    )


def compute_metrics(y_true, y_prob, threshold=0.5):
    """Computes binary classification metrics at a given probability threshold."""
    y_pred = (y_prob >= threshold).astype(int)

    tp = int(np.sum((y_pred == 1) & (y_true == 1)))
    fp = int(np.sum((y_pred == 1) & (y_true == 0)))
    fn = int(np.sum((y_pred == 0) & (y_true == 1)))
    tn = int(np.sum((y_pred == 0) & (y_true == 0)))

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall) / (precision + recall) if (precision + recall) > 0 else 0.0

    try:
        from sklearn.metrics import roc_auc_score
        auc = float(roc_auc_score(y_true, y_prob))
    except Exception:
        auc = 0.5

    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "auc": round(auc, 4),
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
    }


def find_optimal_threshold(y_val, y_val_prob):
    """Finds probability threshold maximizing F1 on the validation cohort."""
    best_thresh = 0.5
    best_f1 = 0.0

    for t in np.linspace(0.15, 0.75, 61):
        m = compute_metrics(y_val, y_val_prob, threshold=t)
        if m["f1"] > best_f1:
            best_f1 = m["f1"]
            best_thresh = float(round(t, 3))

    return best_thresh, best_f1


def main():
    args = parse_args()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    train_df, val_df, test_df, split_info = load_and_split_data(args.data)

    X_train, y_train = train_df[FEATURE_COLS].values, train_df[TARGET_COL].values
    X_val, y_val = val_df[FEATURE_COLS].values, val_df[TARGET_COL].values
    X_test, y_test = test_df[FEATURE_COLS].values, test_df[TARGET_COL].values

    n_pos = int(np.sum(y_train == 1))
    n_neg = int(np.sum(y_train == 0))
    scale_pos = max(1.0, round(n_neg / max(n_pos, 1), 2))
    print(f"[M3 Train] Class weighting scale_pos_weight = {scale_pos}")

    model = create_model(args.model_family, scale_pos)
    print(f"[M3 Train] Fitting {model.__class__.__name__} on {len(FEATURE_COLS)} features...")
    model.fit(X_train, y_train)

    # Validation & threshold search
    val_probs = model.predict_proba(X_val)[:, 1]
    optimal_thresh, val_f1 = find_optimal_threshold(y_val, val_probs)
    val_metrics = compute_metrics(y_val, val_probs, threshold=optimal_thresh)
    print(f"[M3 Train] Optimal decision threshold = {optimal_thresh} (Val F1 = {val_f1:.4f})")
    print(f"  Val Precision : {val_metrics['precision']:.2%}")
    print(f"  Val Recall    : {val_metrics['recall']:.2%}")
    print(f"  Val ROC-AUC   : {val_metrics['auc']:.4f}")

    # Holdout Test set evaluation (out-of-time)
    test_probs = model.predict_proba(X_test)[:, 1]
    test_metrics = compute_metrics(y_test, test_probs, threshold=optimal_thresh)
    print("\n[M3 Train] === Out-of-Time Holdout Test Performance (Full 14 Features) ===")
    print(f"  Test Precision: {test_metrics['precision']:.2%}")
    print(f"  Test Recall   : {test_metrics['recall']:.2%}")
    print(f"  Test F1 Score : {test_metrics['f1']:.4f}")
    print(f"  Test ROC-AUC  : {test_metrics['auc']:.4f}")

    # Feature importances
    if hasattr(model, "feature_importances_"):
        importances = {
            f: round(float(imp), 4)
            for f, imp in sorted(zip(FEATURE_COLS, model.feature_importances_), key=lambda x: x[1], reverse=True)
        }
    else:
        importances = {f: 0.0 for f in FEATURE_COLS}

    print("\n[M3 Train] Top 5 EWS Distinguishing Features:")
    for f, imp in list(importances.items())[:5]:
        print(f"    - {f:30s}: {imp:.4f}")

    # ── Leakage Ablation: drop partial_payment_rate & term_completion_pct ─────
    ablation_model = create_model(args.model_family, scale_pos)
    ablation_model.fit(train_df[ABLATION_FEATURE_COLS].values, y_train)
    abl_val_probs = ablation_model.predict_proba(val_df[ABLATION_FEATURE_COLS].values)[:, 1]
    abl_thresh, _ = find_optimal_threshold(y_val, abl_val_probs)
    abl_val_metrics = compute_metrics(y_val, abl_val_probs, threshold=abl_thresh)
    abl_test_probs = ablation_model.predict_proba(test_df[ABLATION_FEATURE_COLS].values)[:, 1]
    abl_test_metrics = compute_metrics(y_test, abl_test_probs, threshold=abl_thresh)

    if hasattr(ablation_model, "feature_importances_"):
        abl_importances = {
            f: round(float(imp), 4)
            for f, imp in sorted(
                zip(ABLATION_FEATURE_COLS, ablation_model.feature_importances_),
                key=lambda x: x[1],
                reverse=True,
            )
        }
    else:
        abl_importances = {f: 0.0 for f in ABLATION_FEATURE_COLS}

    print("\n[M3 Train] === Leakage Ablation (Without partial_payment_rate & term_completion_pct) ===")
    print(f"  Ablation Threshold: {abl_thresh}")
    print(f"  Ablation Precision: {abl_test_metrics['precision']:.2%}")
    print(f"  Ablation Recall   : {abl_test_metrics['recall']:.2%}")
    print(f"  Ablation F1 Score : {abl_test_metrics['f1']:.4f} (delta {abl_test_metrics['f1'] - test_metrics['f1']:+.4f})")
    print(f"  Ablation ROC-AUC  : {abl_test_metrics['auc']:.4f} (delta {abl_test_metrics['auc'] - test_metrics['auc']:+.4f})")

    # Save artifacts
    model_path = output_dir / "ews_model.joblib"
    meta_path = output_dir / "model_metadata.json"

    joblib.dump(model, model_path)
    metadata = {
        "model_name": "M3 EWS Loan Distress Classifier",
        "algorithm": model.__class__.__name__,
        "features": FEATURE_COLS,
        "split": split_info,
        "optimal_threshold": optimal_thresh,
        "metrics_val": val_metrics,
        "metrics_test": test_metrics,
        "feature_importances": importances,
        "leakage_ablation": {
            "dropped_features": ABLATION_DROPPED_FEATURES,
            "features": ABLATION_FEATURE_COLS,
            "optimal_threshold": abl_thresh,
            "metrics_val": abl_val_metrics,
            "metrics_test": abl_test_metrics,
            "f1_delta": round(abl_test_metrics["f1"] - test_metrics["f1"], 4),
            "auc_delta": round(abl_test_metrics["auc"] - test_metrics["auc"], 4),
            "feature_importances": abl_importances,
        },
    }

    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    print(f"\n[M3 Train] Artifacts saved:")
    print(f"  Model    : {model_path}")
    print(f"  Metadata : {meta_path}")


if __name__ == "__main__":
    main()
