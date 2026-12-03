#!/usr/bin/env python
"""Evaluate the early-warning thresholds — §7 of the AI Opportunity Review.

    Be sceptical of accuracy claims. If only 5% of students are at risk, a model
    that flags nobody is still 95% "accurate" and useless — we need to look at
    precision and recall.

The thresholds in ``store._recompute`` (attendance < 75%, average < 40%) were
chosen by hand and have never been checked against anything. This reports what
can honestly be measured, and refuses to report what cannot.

WITHOUT outcome labels it prints the base rate and a threshold sweep. Those
calibrate reach — how many children a threshold puts in front of a teacher — but
they say nothing about whether the right children are flagged. No accuracy claim
is possible from this alone, and the tool says so rather than printing a
reassuring number.

WITH labels (--labels labels.csv, columns: student_id,at_risk where at_risk is
1/0) it computes precision, recall, F1 and the base rate together, because any
one of them alone is misleading.

    ./scripts/evaluate_early_warning.py
    ./scripts/evaluate_early_warning.py --labels outcomes.csv

Env: source .env.development; PYTHONPATH must include libs/py-common.
"""
from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

_SVC = Path(__file__).resolve().parents[1] / "backend" / "analytics-service"
sys.path.insert(0, str(_SVC))

from sqlalchemy import select  # noqa: E402

from app import store  # noqa: E402


def flagged(p, att_cut: float, score_cut: float) -> int:
    """Number of academic risk flags under the given thresholds.

    Mirrors ``store._recompute``: fee arrears are excluded on purpose — they
    measure household income, not a learner's need for support.
    """
    n = 0
    if p.attendance_pct is not None and p.attendance_pct < att_cut:
        n += 1
    if p.avg_score is not None and p.avg_score < score_cut:
        n += 1
    return n


def risk_of(n_flags: int) -> str:
    return "high" if n_flags >= 2 else "watch" if n_flags else "ok"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--labels", help="CSV of ground truth: student_id,at_risk (1/0)")
    ap.add_argument("--school", help="restrict to one school_id")
    args = ap.parse_args()

    with store._scoped(bypass=True) as s:  # noqa: SLF001 — offline analysis tool
        stmt = select(store.StudentProfile)
        if args.school:
            stmt = stmt.where(store.StudentProfile.school_id == args.school)
        profiles = list(s.scalars(stmt))

    if not profiles:
        print("No profiles in the store — run scripts/backfill_student_profiles.py first.")
        return 1

    n = len(profiles)
    have_attendance = sum(1 for p in profiles if p.attendance_pct is not None)
    have_score = sum(1 for p in profiles if p.avg_score is not None)

    print(f"Cohort: {n} profiles "
          f"({have_attendance} with attendance, {have_score} with a mark)\n")

    # --- Base rate at the shipped thresholds --------------------------------
    counts = {"high": 0, "watch": 0, "ok": 0}
    for p in profiles:
        counts[risk_of(flagged(p, 75.0, 40.0))] += 1
    flagged_n = counts["high"] + counts["watch"]
    print("At the shipped thresholds (attendance <75%, average <40%):")
    print(f"  high {counts['high']}  watch {counts['watch']}  ok {counts['ok']}")
    print(f"  base rate flagged: {flagged_n}/{n} = {flagged_n / n:.1%}")
    print(f"  a model that flagged NOBODY would be {1 - flagged_n / n:.1%} 'accurate'")
    print("  -> which is exactly why accuracy is the wrong measure here.\n")

    # --- Coverage caveat ----------------------------------------------------
    if have_score < n:
        missing = n - have_score
        print(f"WARNING: {missing}/{n} profiles have no mark recorded, so the "
              f"'failing average' signal cannot fire for them. Those students can "
              f"only ever be flagged on attendance — the model is effectively "
              f"single-signal for {missing / n:.0%} of the cohort.\n")

    # --- Threshold sweep ----------------------------------------------------
    print("Threshold sweep — how many children each cut puts in front of a teacher:")
    print(f"  {'attendance<':>12} {'avg<':>6} {'high':>6} {'watch':>6} {'flagged':>8} {'% cohort':>9}")
    for att_cut in (60.0, 70.0, 75.0, 80.0, 85.0):
        for score_cut in (33.0, 40.0, 50.0):
            c = {"high": 0, "watch": 0, "ok": 0}
            for p in profiles:
                c[risk_of(flagged(p, att_cut, score_cut))] += 1
            f = c["high"] + c["watch"]
            mark = "  <- shipped" if (att_cut, score_cut) == (75.0, 40.0) else ""
            print(f"  {att_cut:>12.0f} {score_cut:>6.0f} {c['high']:>6} {c['watch']:>6} "
                  f"{f:>8} {f / n:>8.0%}{mark}")

    # --- Accuracy, only if there is something to be accurate about ----------
    if not args.labels:
        print("\nNo --labels supplied, so precision and recall are NOT reported.")
        print("They are not merely unmeasured here — they are uncomputable: the")
        print("platform records no outcome for a student (every student row is")
        print("'active', and no exam results exist), so there is nothing to check")
        print("a prediction against. Until an outcome is recorded — a dropout, a")
        print("retained year, a teacher's 'this child needed help' — any accuracy")
        print("claim about this model is unfounded.")
        return 0

    truth: dict[str, int] = {}
    with open(args.labels, newline="") as fh:
        for row in csv.DictReader(fh):
            truth[row["student_id"]] = int(row["at_risk"])

    tp = fp = fn = tn = 0
    for p in profiles:
        if p.student_id not in truth:
            continue
        pred = 1 if flagged(p, 75.0, 40.0) else 0
        act = truth[p.student_id]
        if pred and act:
            tp += 1
        elif pred and not act:
            fp += 1
        elif act:
            fn += 1
        else:
            tn += 1

    labelled = tp + fp + fn + tn
    if not labelled:
        print("\nNone of the labelled students are in the store.")
        return 1

    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    base = (tp + fn) / labelled

    print(f"\nAgainst {labelled} labelled students:")
    print(f"  base rate at-risk: {base:.1%}   (flag-nobody 'accuracy': {1 - base:.1%})")
    print(f"  precision {precision:.2f}  — of those flagged, this share truly needed help")
    print(f"  recall    {recall:.2f}  — of those who needed help, this share was flagged")
    print(f"  F1        {f1:.2f}")
    print(f"  tp {tp}  fp {fp}  fn {fn}  tn {tn}")
    print("\nRead recall first: a missed child (fn) is a worse outcome than an "
          "unnecessary check-in (fp), so a low-precision, high-recall setting is "
          "usually the right trade for pastoral support.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
