#!/usr/bin/env python
"""Fairness audit for the early-warning model — §11 of the AI Opportunity Review.

    Regular checks that the predictive models aren't being unfair, with someone
    specifically responsible.

§7 names the specific worry:

    Fee delay is really a signal of family income, so the model will tend to flag
    poorer children. The output has to lead to support, never punishment, and we
    should check it isn't unfairly flagging particular groups.

Fee arrears were removed from the risk computation, but "we removed the column"
is not the same as "the output is no longer correlated with income" — a proxy can
re-enter through attendance, which itself tracks hardship. This measures the
outcome rather than trusting the intent, and is meant to be run on a schedule
with a named owner.

Two things it deliberately does:

* It reports the DISPARITY RATIO (lowest group's flag rate ÷ highest group's),
  against the conventional 0.8 threshold. A ratio alone is not proof of unfair
  treatment — a real difference in need would also show up — but a ratio far from
  1.0 is the signal that a human has to go and look.
* It refuses to draw a conclusion from too few students. With a handful of
  children in a group, one flag swings the rate enormously; reporting that as a
  finding would be worse than reporting nothing, because it invites action on
  noise. Groups under --min-group are reported and explicitly excluded.

    ./scripts/audit_fairness.py
    ./scripts/audit_fairness.py --min-group 30      # stricter evidence bar

Exit code 2 if any adequately-sized group fails the ratio test, so this can gate
a scheduled job.
"""
from __future__ import annotations

import argparse
import os
import sys
from collections import defaultdict
from pathlib import Path

_SVC = Path(__file__).resolve().parents[1] / "backend" / "analytics-service"
sys.path.insert(0, str(_SVC))

import psycopg  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app import store  # noqa: E402

RATIO_FLOOR = 0.8  # conventional "four-fifths" adverse-impact threshold


def _sync_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set — source .env.development first")
    return url.replace("postgresql+asyncpg", "postgresql")


def report_group(title: str, groups: dict[str, list[bool]], min_group: int) -> bool:
    """Print flag rates per group. Returns True if a sized group fails the ratio."""
    print(f"\n{title}")
    if not groups:
        print("  (no data)")
        return False

    rates: dict[str, float] = {}
    for name, flags in sorted(groups.items()):
        n = len(flags)
        k = sum(flags)
        rate = k / n if n else 0.0
        sized = n >= min_group
        note = "" if sized else f"  <- under --min-group={min_group}, excluded"
        print(f"  {str(name):<14} n={n:<4} flagged={k:<4} rate={rate:>6.1%}{note}")
        if sized:
            rates[name] = rate

    if len(rates) < 2:
        print(f"  -> no conclusion: fewer than two groups meet the {min_group}-student bar.")
        return False

    lo_name, lo = min(rates.items(), key=lambda kv: kv[1])
    hi_name, hi = max(rates.items(), key=lambda kv: kv[1])
    if hi == 0:
        print("  -> no group is flagged; nothing to compare.")
        return False

    ratio = lo / hi
    verdict = "OK" if ratio >= RATIO_FLOOR else "REVIEW"
    print(f"  -> disparity ratio {ratio:.2f} ({lo_name} {lo:.1%} vs {hi_name} {hi:.1%}) "
          f"[floor {RATIO_FLOOR}] {verdict}")
    if ratio < RATIO_FLOOR:
        print(f"     A human must check whether this reflects real difference in need "
              f"or a proxy the model has picked up.")
    return ratio < RATIO_FLOOR


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-group", type=int, default=20,
                    help="smallest group size that may support a conclusion (default 20)")
    ap.add_argument("--school", help="restrict to one school_id")
    args = ap.parse_args()

    with store._scoped(bypass=True) as s:  # noqa: SLF001 — offline audit tool
        stmt = select(store.StudentProfile)
        if args.school:
            stmt = stmt.where(store.StudentProfile.school_id == args.school)
        profiles = list(s.scalars(stmt))

    if not profiles:
        print("No profiles in the store — run scripts/backfill_student_profiles.py first.")
        return 1

    # Demographics live in erp-service's tables; the audit legitimately spans them.
    demo: dict[str, dict] = {}
    with psycopg.connect(_sync_url(), connect_timeout=15) as conn, conn.cursor() as cur:
        cur.execute("begin")
        cur.execute("set local app.bypass_rls='on'")
        for sid, gender, section in cur.execute(
            "SELECT id, gender, section_id FROM students"
        ).fetchall():
            demo[str(sid)] = {"gender": gender or "unknown",
                              "section": str(section) if section else "unassigned"}
        cur.execute("rollback")

    flagged = {p.student_id: bool(p.flags) for p in profiles}
    total = len(profiles)
    n_flagged = sum(flagged.values())
    print(f"Cohort: {total} profiles, {n_flagged} flagged ({n_flagged / total:.1%})")
    print(f"Evidence bar: groups need >= {args.min_group} students to support a conclusion.")

    failures = False

    # 1. The §7 worry, measured directly: does the output still track arrears,
    #    even though arrears were removed from the computation?
    by_fee: dict[str, list[bool]] = defaultdict(list)
    for p in profiles:
        if p.fee_outstanding is None:
            continue
        bucket = "arrears" if p.fee_outstanding > 0 else "no arrears"
        by_fee[bucket].append(bool(p.flags))
    failures |= report_group(
        "By fee status (income proxy — the §7 concern):", by_fee, args.min_group)

    # 2. Protected attribute available on the roster.
    by_gender: dict[str, list[bool]] = defaultdict(list)
    for p in profiles:
        d = demo.get(p.student_id)
        if d:
            by_gender[d["gender"]].append(bool(p.flags))
    failures |= report_group("By gender:", by_gender, args.min_group)

    # 3. Section can stand in for streaming/setting, where flags concentrating in
    #    one class often says more about the teaching than the children.
    by_section: dict[str, list[bool]] = defaultdict(list)
    for p in profiles:
        d = demo.get(p.student_id)
        if d:
            by_section[d["section"][:8]].append(bool(p.flags))
    failures |= report_group("By section:", by_section, args.min_group)

    # A hard invariant, not a statistic: after the §7 fix, no flag text may
    # mention fees and no child may be flagged on arrears alone.
    bad = [p for p in profiles
           if any("fee" in f.lower() for f in (p.flags or []))
           or ((p.fee_outstanding or 0) > 0 and not p.flags and p.risk != "ok")]
    print("\nInvariant — fee arrears never constitute a flag:")
    print(f"  {'PASS' if not bad else 'FAIL'}  ({len(bad)} violation(s))")
    failures |= bool(bad)

    print("\nOwner: this audit needs a named person accountable for acting on it "
          "(§11). Schedule it, and record who reviewed each run.")
    return 2 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
