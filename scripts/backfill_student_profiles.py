#!/usr/bin/env python
"""Backfill the `student_profiles` feature store from existing ERP data.

The store is fed by the event bus, so it only ever reflects writes made *after*
the emitters were wired — a school that has been running for months shows up
empty. This replays the history it missed.

It folds through ``store.apply_event`` rather than publishing to MQTT, so the
backfill is deterministic (no broker round-trip to wait on) and uses exactly the
same reducer as the live consumer. ``apply_event`` is idempotent — attendance is
a {date: status} map and scores are a {exam_id: pct} map — so re-running this is
safe and will not double-count.

    ./scripts/backfill_student_profiles.py            # all schools
    ./scripts/backfill_student_profiles.py --school <uuid>
    ./scripts/backfill_student_profiles.py --dry-run

Env: reads DATABASE_URL (and the rest of .env.development) the same way the
services do; needs PYTHONPATH to include libs/py-common.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# analytics-service owns the store module.
_SVC = Path(__file__).resolve().parents[1] / "backend" / "analytics-service"
sys.path.insert(0, str(_SVC))

import psycopg  # noqa: E402

from app import store  # noqa: E402
from skolar_common.events import EventEnvelope, EventType  # noqa: E402


def _sync_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set — source .env.development first")
    return url.replace("postgresql+asyncpg", "postgresql")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--school", help="only this school_id (default: all)")
    ap.add_argument("--dry-run", action="store_true", help="count only, write nothing")
    args = ap.parse_args()

    where, params = "person_type = 'student'", []
    if args.school:
        where += " AND school_id = %s"
        params.append(args.school)

    with psycopg.connect(_sync_url(), connect_timeout=15) as conn, conn.cursor() as cur:
        # The source tables are RLS-scoped; a backfill legitimately spans tenants.
        cur.execute("begin")
        cur.execute("set local app.bypass_rls='on'")

        attendance = cur.execute(
            f"SELECT school_id, person_id, date, status FROM attendance WHERE {where} "
            "ORDER BY date",
            params,
        ).fetchall()

        # Marks are stored absolute; the store keeps a percentage, so max_marks
        # comes from the exam. Zero/NULL max_marks would divide by zero, and a
        # result with no exam row cannot be scaled at all — both are skipped
        # rather than folded in as a bogus 0%.
        results = cur.execute(
            "SELECT r.school_id, r.student_id, r.exam_id, r.marks_obtained, e.max_marks "
            "FROM exam_results r JOIN exams e ON e.id = r.exam_id "
            "WHERE coalesce(e.max_marks, 0) > 0"
            + (" AND r.school_id = %s" if args.school else ""),
            [args.school] if args.school else [],
        ).fetchall()

        name_rows = cur.execute(
            "SELECT id, school_id, "
            "       trim(both from coalesce(first_name,'') || ' ' || coalesce(last_name,'')) "
            "FROM students" + (" WHERE school_id = %s" if args.school else ""),
            [args.school] if args.school else [],
        ).fetchall()
        cur.execute("rollback")

    names = {str(sid): nm for sid, _sc, nm in name_rows}
    print(f"  source: {len(attendance)} attendance rows, {len(results)} exam results, "
          f"{len(name_rows)} students")

    if args.dry_run:
        print("  dry run — nothing written")
        return 0

    store.init_db()
    for school_id, person_id, day, status in attendance:
        store.apply_event(
            EventEnvelope(
                type=EventType.ATTENDANCE_MARKED,
                school_id=str(school_id),
                student_id=str(person_id),
                payload={"date": day.isoformat(), "status": (status or "").lower()},
            )
        )
    print(f"  folded {len(attendance)} attendance events")

    for school_id, student_id, exam_id, marks, max_marks in results:
        store.apply_event(
            EventEnvelope(
                type=EventType.EXAM_GRADED,
                school_id=str(school_id),
                student_id=str(student_id),
                payload={
                    "exam_id": str(exam_id),
                    "score_pct": float(marks) / float(max_marks) * 100,
                },
            )
        )
    print(f"  folded {len(results)} exam results")

    # apply_event carries no display name, so fill it from the roster afterwards.
    filled = 0
    with store._scoped(bypass=True) as s:  # noqa: SLF001 — same package
        from sqlalchemy import select

        for p in s.scalars(select(store.StudentProfile)):
            nm = names.get(p.student_id)
            if nm and p.name != nm:
                p.name = nm
                filled += 1
    print(f"  set {filled} display names")

    with store._scoped(bypass=True) as s:  # noqa: SLF001
        from sqlalchemy import func, select

        total = s.scalar(select(func.count()).select_from(store.StudentProfile))
        by_risk = dict(
            s.execute(
                select(store.StudentProfile.risk, func.count()).group_by(store.StudentProfile.risk)
            ).all()
        )
    print(f"  store now: {total} profiles, by risk {by_risk}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
