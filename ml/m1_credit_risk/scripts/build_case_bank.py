"""Build the reliance-study case bank: past loans whose outcome is already known.

A study model is trained WITHOUT a held-out set of centres (same pipeline as production), so the
cases it scores are as unseen as a new application. We keep only clear recommendations
(approve = low band, reject = high band) and pick a fixed mix where the AI is right and where it
is wrong, because over-reliance can only be measured on cases where the AI is wrong.

Output (local only, artifacts/ is gitignored): artifacts/study_cases.json
Usage (from ml/):  python m1_credit_risk/scripts/build_case_bank.py
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import shap

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "train"))
sys.path.insert(0, str(ROOT / "serve"))

from features.schema import OVERDUE_TARGET, V2_FEATURES, add_overdue_label, add_v2_features, overdue_band  # noqa: E402
from scoring import RAW_INPUTS, field_contributions  # noqa: E402
from train_xgb import DATA_DEFAULT, MODEL_DIR, build_pipeline  # noqa: E402

OUT = MODEL_DIR / "study_cases.json"
STUDY_MODEL_VERSION = "m1-overdue-xgb-v2-study"
RECOMMEND = {"low": "approve", "medium": "review", "high": "reject"}


def build(df: pd.DataFrame, per_rec: int = 10, wrong_per_rec: int = 3, seed: int = 7) -> list[dict]:
    rng = np.random.default_rng(seed)
    centres = df["center"].unique()
    held = set(rng.choice(centres, size=len(centres) // 5, replace=False))
    test = df[df["center"].isin(held)].reset_index(drop=True)
    pipe = build_pipeline("xgb").fit(df.loc[~df["center"].isin(held), V2_FEATURES],
                                     df.loc[~df["center"].isin(held), OVERDUE_TARGET])
    pre, model = pipe.named_steps["pre"], pipe.named_steps["model"]
    x = pre.transform(test[V2_FEATURES])
    test["p"] = model.predict_proba(x)[:, 1]
    test["rec"] = [RECOMMEND[overdue_band(p)] for p in test["p"]]
    test["correct"] = ((test["rec"] == "approve") & (test[OVERDUE_TARGET] == 0)) | \
                      ((test["rec"] == "reject") & (test[OVERDUE_TARGET] == 1))

    # Many loans share identical terms (same product, branch, amount); an officer must never see
    # two identical cases with different "right" answers, so keep one loan per set of terms.
    unique = test.sample(frac=1, random_state=seed).drop_duplicates(subset=RAW_INPUTS)
    picks = []
    for rec in ("approve", "reject"):
        pool = unique[unique["rec"] == rec]
        for correct, n in ((False, wrong_per_rec), (True, per_rec - wrong_per_rec)):
            sub = pool[pool["correct"] == correct]
            if len(sub) < n:
                raise SystemExit(f"only {len(sub)} {rec}/{'right' if correct else 'wrong'} cases, need {n}")
            picks += sub.sample(n, random_state=int(rng.integers(1 << 31))).index.tolist()
    picks = rng.permutation(picks)  # so right/wrong cases are not shown in blocks

    explainer = shap.TreeExplainer(model)
    cases = []
    for i, idx in enumerate(picks, 1):
        row = test.loc[idx]
        per_field = field_contributions(pre, np.asarray(explainer.shap_values(x[[idx]]))[0])
        top = sorted(per_field, key=lambda t: abs(t[1]), reverse=True)[:8]
        cases.append({
            "case_no": i,
            "features": {c: (row[c].item() if hasattr(row[c], "item") else row[c]) for c in RAW_INPUTS},
            "overdue_prob": round(float(row["p"]), 4),
            "risk_band": overdue_band(float(row["p"])),
            "recommendation": row["rec"],
            "top_factors": [{"feature": n, "value": (row[n].item() if hasattr(row[n], "item") else row[n]),
                             "shap_logodds": round(v, 4),
                             "direction": "increases_risk" if v > 0 else "reduces_risk"} for n, v in top],
            "actual_overdue": bool(row[OVERDUE_TARGET]),
            "ai_correct": bool(row["correct"]),
            "model_version": STUDY_MODEL_VERSION,
        })
    return cases


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=DATA_DEFAULT)
    args = ap.parse_args()
    df = add_overdue_label(add_v2_features(pd.read_csv(args.data)))
    cases = build(df)
    OUT.write_text(json.dumps({"model_version": STUDY_MODEL_VERSION, "cases": cases}, indent=2), encoding="utf-8")
    wrong = sum(not c["ai_correct"] for c in cases)
    print(f"{len(cases)} cases ({wrong} where the AI is wrong) -> {OUT}")


if __name__ == "__main__":
    main()
