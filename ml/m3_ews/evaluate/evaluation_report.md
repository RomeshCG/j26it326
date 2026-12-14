# M3 Early Warning System — Comparative Evaluation Report

## 1. Executive Summary

The EWS predictive model was evaluated on an **out-of-time holdout cohort of 1087 loans** (disbursed 2026-06-10 to 2026-07-31, across 484 centers) against the **True DPD >= 30 (PAR30)** baseline.

### Benchmark Comparison (Out-of-Time Holdout Cohort)

| Metric | True DPD >= 30 (PAR30) | EWS (XGBoost, 14 features) | Difference |
| :--- | :--- | :--- | :--- |
| **Precision** | 100.00% | 8.63% | -91.37% |
| **Recall** | 100.00% | 100.00% | +0.00% |
| **F1-Score** | 1.0000 | 0.1588 | -0.8412 |
| **Prediction Lead Time** | 0 days (reactive) | *Pending longitudinal snapshots* | *Requires multi-period panel data* |

*Reference — reactive `DPD >= 15` baseline on the same holdout:* Precision 24.62%, Recall 100.00%, F1 0.3951.

## 2. Leakage Ablation Study

To test sensitivity to snapshot-coupled features, we retrained the model on the identical out-of-time split without `partial_payment_rate`, `term_completion_pct` (12 features):

| Model Variant | Precision | Recall | F1-Score | ROC-AUC |
| :--- | :--- | :--- | :--- | :--- |
| **Full Interim Model (14 features)** | 8.63% | 100.00% | 0.1588 | 0.8305 |
| **Ablated Model (without `partial_payment_rate`, `term_completion_pct`)** | 2.97% | 96.88% | 0.0576 (-0.1012) | 0.6876 (-0.1429) |

## 3. Top Distinguishing Distress Signals

- **`partial_payment_rate`**: 0.6246
- **`term_completion_pct`**: 0.0883
- **`promise_kept_rate`**: 0.0837
- **`outstanding_principal`**: 0.0587
- **`days_since_last_payment`**: 0.0419

## 4. Confusion Matrix Breakdown (Holdout Test Cohort)

- **True Positives (TP)**: 32
- **False Positives (FP)**: 339
- **False Negatives (FN)**: 0
- **True Negatives (TN)**: 716

## 5. Methodology & Data Integrity Notes

- **Dataset**: 1087 out-of-time holdout records evaluated from partner microfinance loan book (`par30_clean_no_pii.csv`).
- **Split Strategy**: Out-of-time chronological split by `disb_date` (Train: 2025-01-06 to 2026-03-31; Val: 2026-03-31 to 2026-06-10; Test: 2026-06-10 to 2026-07-31).
- **Feature Hygiene**: Dropped duplicate `repayment_on_time_rate_6m` (previously identical to `repayment_on_time_rate_3m`); `dpd` is retained solely as a baseline column and excluded from model features.
- **Longitudinal Note**: Because the current loan book dataset is a single cross-sectional snapshot, `DPD >= 30` coincides with the cross-sectional `par30_label` definition. True predictive lead-time advantage will be empirically measured once monthly partner PAR snapshots are integrated.

*Report generated automatically by M3 evaluation suite.*
