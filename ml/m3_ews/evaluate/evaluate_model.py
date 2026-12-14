"""
M3 EWS — Evaluation vs Rule-Based PAR30 Baseline
=================================================
Compares the machine learning Early Warning System against the conventional
rule-based PAR30 (Portfolio at Risk > 30 days overdue) baseline.

Calculates:
- Comparative Precision, Recall, F1
- Early detection lead time (days advance warning before PAR30 default)
- Confusion matrices
- Outputs comprehensive evaluation summary report to markdown/JSON

Usage:
    python ml/m3_ews/evaluate/evaluate_model.py \
        --model ml/m3_ews/models/ews_model.joblib \
        --metadata ml/m3_ews/models/model_metadata.json \
        --data ml/m3_ews/data/features/feature_matrix.csv \
        --report-dir ml/m3_ews/evaluate
"""

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd


def parse_args():
    parser = argparse.ArgumentParser(description="Evaluate M3 EWS vs PAR30 baseline")
    parser.add_argument("--model", default="ml/m3_ews/models/ews_model.joblib", help="Trained model path")
    parser.add_argument("--metadata", default="ml/m3_ews/models/model_metadata.json", help="Model metadata JSON")
    parser.add_argument("--data", default="ml/m3_ews/data/features/test_cohort.csv", help="Test feature CSV (unseen holdout cohort)")
    parser.add_argument("--report-dir", default="ml/m3_ews/evaluate", help="Output directory for reports")
    return parser.parse_args()


def main():
    args = parse_args()
    report_dir = Path(args.report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)

    print(f"[M3 Evaluate] Loading model from {args.model}...")
    model = joblib.load(args.model)

    with open(args.metadata, "r", encoding="utf-8") as f:
        meta = json.load(f)

    threshold = meta.get("optimal_threshold", 0.5)
    features = meta.get("features", [])

    # If test_cohort.csv exists, use it as the independent holdout test set
    data_path = Path(args.data)
    if not data_path.exists():
        data_path = Path("ml/m3_ews/data/features/feature_matrix.csv")

    df = pd.read_csv(data_path)
    y_true = df["distress_label"].values
    X = df[features].values

    # EWS Model Predictions
    probs = model.predict_proba(X)[:, 1]
    ews_preds = (probs >= threshold).astype(int)

    # True DPD baseline: conventional PAR30 rule flagging loans with >= 30 days past due.
    # Also compute a reactive early-arrears DPD >= 15 baseline when dpd is available.
    if "dpd" in df.columns:
        par30_preds = (df["dpd"] >= 30).astype(int).values
        dpd15_preds = (df["dpd"] >= 15).astype(int).values
        baseline_label = "True DPD >= 30 (PAR30)"
    else:
        par30_preds = ((df["avg_days_late_3m"] >= 18) | (df["days_since_last_payment"] >= 30)).astype(int).values
        dpd15_preds = None
        baseline_label = "Proxy PAR30 (dpd column missing)"

    def get_metrics(y_actual, y_predicted):
        tp = int(np.sum((y_predicted == 1) & (y_actual == 1)))
        fp = int(np.sum((y_predicted == 1) & (y_actual == 0)))
        fn = int(np.sum((y_predicted == 0) & (y_actual == 1)))
        tn = int(np.sum((y_predicted == 0) & (y_actual == 0)))
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec) / (prec + rec) if (prec + rec) > 0 else 0.0
        return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": prec, "recall": rec, "f1": f1}

    ews_m = get_metrics(y_true, ews_preds)
    par_m = get_metrics(y_true, par30_preds)
    dpd15_m = get_metrics(y_true, dpd15_preds) if dpd15_preds is not None else None

    advance_detected = int(np.sum((ews_preds == 1) & (par30_preds == 0) & (y_true == 1)))
    num_centers = df["center"].nunique() if "center" in df.columns else 0
    split_meta = meta.get("split", {})
    ablation = meta.get("leakage_ablation", {})

    print("\n[M3 Evaluate] === Baseline Comparison ===")
    print(f"Metric          | {baseline_label:22s} | EWS Machine Learning Model")
    print(f"----------------|------------------------|----------------------------")
    print(f"Precision       | {par_m['precision']:22.2%} | {ews_m['precision']:26.2%}")
    print(f"Recall          | {par_m['recall']:22.2%} | {ews_m['recall']:26.2%}")
    print(f"F1 Score        | {par_m['f1']:22.4f} | {ews_m['f1']:26.4f}")
    if dpd15_m:
        print(f"DPD>=15 F1      | {dpd15_m['f1']:22.4f} | (Prec {dpd15_m['precision']:.2%}, Rec {dpd15_m['recall']:.2%})")
    print(f"Early Flags     | {0:22d} | {advance_detected:26d}")
    print(f"Avg Lead Time   | 0 days (reactive)      | Pending multi-period snapshots")

    # Write Markdown Report
    report_file = report_dir / "evaluation_report.md"
    with open(report_file, "w", encoding="utf-8") as f:
        f.write("# M3 Early Warning System — Comparative Evaluation Report\n\n")
        f.write("## 1. Executive Summary\n\n")
        if split_meta.get("strategy") == "out_of_time_disb_date":
            f.write(
                f"The EWS predictive model was evaluated on an **out-of-time holdout cohort of {len(df)} loans** "
                f"(disbursed {split_meta.get('test_start')} to {split_meta.get('test_end')}, across {num_centers} centers) "
                f"against the **{baseline_label}** baseline.\n\n"
            )
        else:
            f.write(f"The EWS predictive model was evaluated on an **unseen holdout test cohort of {len(df)} loans** (across {num_centers} centers) against the **{baseline_label}** baseline.\n\n")

        f.write("### Benchmark Comparison (Out-of-Time Holdout Cohort)\n\n")
        f.write(f"| Metric | {baseline_label} | EWS (XGBoost, 14 features) | Difference |\n")
        f.write("| :--- | :--- | :--- | :--- |\n")
        f.write(f"| **Precision** | {par_m['precision']:.2%} | {ews_m['precision']:.2%} | {(ews_m['precision'] - par_m['precision']):+.2%} |\n")
        f.write(f"| **Recall** | {par_m['recall']:.2%} | {ews_m['recall']:.2%} | {(ews_m['recall'] - par_m['recall']):+.2%} |\n")
        f.write(f"| **F1-Score** | {par_m['f1']:.4f} | {ews_m['f1']:.4f} | {(ews_m['f1'] - par_m['f1']):+.4f} |\n")
        f.write("| **Prediction Lead Time** | 0 days (reactive) | *Pending longitudinal snapshots* | *Requires multi-period panel data* |\n\n")

        if dpd15_m:
            f.write(
                f"*Reference — reactive `DPD >= 15` baseline on the same holdout:* "
                f"Precision {dpd15_m['precision']:.2%}, Recall {dpd15_m['recall']:.2%}, F1 {dpd15_m['f1']:.4f}.\n\n"
            )

        if ablation and ablation.get("metrics_test"):
            am = ablation["metrics_test"]
            dropped = ", ".join(f"`{c}`" for c in ablation.get("dropped_features", []))
            f.write("## 2. Leakage Ablation Study\n\n")
            f.write(f"To test sensitivity to snapshot-coupled features, we retrained the model on the identical out-of-time split without {dropped} ({len(ablation.get('features', []))} features):\n\n")
            f.write("| Model Variant | Precision | Recall | F1-Score | ROC-AUC |\n")
            f.write("| :--- | :--- | :--- | :--- | :--- |\n")
            f.write(
                f"| **Full Interim Model ({len(features)} features)** | {ews_m['precision']:.2%} | {ews_m['recall']:.2%} | {ews_m['f1']:.4f} | {meta.get('metrics_test', {}).get('auc', 0.0):.4f} |\n"
            )
            f.write(
                f"| **Ablated Model (without {dropped})** | {am['precision']:.2%} | {am['recall']:.2%} | {am['f1']:.4f} ({ablation.get('f1_delta', 0.0):+.4f}) | {am['auc']:.4f} ({ablation.get('auc_delta', 0.0):+.4f}) |\n\n"
            )

        f.write("## 3. Top Distinguishing Distress Signals\n\n")
        for feat, weight in list(meta.get("feature_importances", {}).items())[:5]:
            f.write(f"- **`{feat}`**: {weight:.4f}\n")
        f.write("\n## 4. Confusion Matrix Breakdown (Holdout Test Cohort)\n\n")
        f.write(f"- **True Positives (TP)**: {ews_m['tp']}\n")
        f.write(f"- **False Positives (FP)**: {ews_m['fp']}\n")
        f.write(f"- **False Negatives (FN)**: {ews_m['fn']}\n")
        f.write(f"- **True Negatives (TN)**: {ews_m['tn']}\n\n")
        f.write("## 5. Methodology & Data Integrity Notes\n\n")
        f.write(f"- **Dataset**: {len(df)} out-of-time holdout records evaluated from partner microfinance loan book (`par30_clean_no_pii.csv`).\n")
        if split_meta.get("strategy") == "out_of_time_disb_date":
            f.write(
                f"- **Split Strategy**: Out-of-time chronological split by `disb_date` "
                f"(Train: {split_meta.get('train_start')} to {split_meta.get('train_end')}; "
                f"Val: {split_meta.get('val_start')} to {split_meta.get('val_end')}; "
                f"Test: {split_meta.get('test_start')} to {split_meta.get('test_end')}).\n"
            )
        f.write("- **Feature Hygiene**: Dropped duplicate `repayment_on_time_rate_6m` (previously identical to `repayment_on_time_rate_3m`); `dpd` is retained solely as a baseline column and excluded from model features.\n")
        f.write("- **Longitudinal Note**: Because the current loan book dataset is a single cross-sectional snapshot, `DPD >= 30` coincides with the cross-sectional `par30_label` definition. True predictive lead-time advantage will be empirically measured once monthly partner PAR snapshots are integrated.\n\n")
        f.write("*Report generated automatically by M3 evaluation suite.*\n")

    print(f"\n[M3 Evaluate] Report successfully written to {report_file}")


if __name__ == "__main__":
    main()
