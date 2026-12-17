"""Narrative tests: direction words follow the data, and no number is invented.
Run: python narrative/test_narrative.py"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from narrative_engine import generate_grounded_narrative  # noqa: E402


def trend(ind, label, base, cur, contrib):
    return {"indicator": ind, "label": label, "baseline": base, "current": cur,
            "relativeChange": (cur - base) / base, "contribution": contrib}


def mdi(trends):
    return {"score": 24.0, "threshold": 20.0, "state": "alert", "month": "2026-07",
            "changeVelocity": 1.0, "contributingTrends": trends}


# Dropout going UP is adverse: the text must say "rose", not "fell".
out = generate_grounded_narrative(mdi([
    trend("dropout", "Monthly dropout rate", 0.030, 0.036, 2.0),
    trend("female", "Female borrowers share", 0.79, 0.75, 1.3),
    trend("avg_loan_size", "Average loan size", 70000.0, 66000.0, -0.9),
]))
s = out["social_summary"]
assert "Monthly dropout rate rose" in s, s
assert "Female borrowers share fell" in s, s

# Average loan size went DOWN: no claim of a shift to larger loans.
assert "larger loans" not in out["tradeoff_analysis"], out["tradeoff_analysis"]

# Loan size UP: the larger-loans claim is allowed.
up = generate_grounded_narrative(mdi([
    trend("avg_loan_size", "Average loan size", 70000.0, 76000.0, 1.3),
    trend("female", "Female borrowers share", 0.79, 0.75, 1.3),
]))
assert "larger loans" in up["tradeoff_analysis"], up["tradeoff_analysis"]

# Every percentage in the social summary must come from the evidence.
allowed = set()
for t in mdi([trend("dropout", "", 0.030, 0.036, 2.0), trend("female", "", 0.79, 0.75, 1.3)])["contributingTrends"]:
    allowed |= {f"{t['baseline']:.1%}", f"{t['current']:.1%}", f"{t['relativeChange']:+.1%}"}
for num in re.findall(r"[+-]?\d+\.\d%", s):
    assert num in allowed, f"invented number {num} in: {s}"

print("narrative tests passed")
