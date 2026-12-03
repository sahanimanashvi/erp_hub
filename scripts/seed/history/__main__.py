#!/usr/bin/env python
"""Green Valley School as a school that has run on Skolar since April 2024.

    DATABASE_URL=postgresql://<superuser>@<host>:<port>/skolar python scripts/seed/history [--only s02_students,...]

Run after seed_login_accounts.py and demo_school.py (seed_all.sh does all three):
demo_school.py builds the current session's classes, roster, staff and
timetable; this builds everything with a date on it, for 2024-25, 2025-26 and
2026-27 up to today - and the families, profiles and settings a school that has
been open for years has filled in.

As the database superuser (row-level security holds the app role back).
Idempotent and deterministic; each step commits on its own, so a failure leaves
the steps before it in place and names the one that broke.
"""
from __future__ import annotations

import argparse
import importlib
import os
import sys
import time as _time
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import psycopg  # noqa: E402
from ctx import Ctx  # noqa: E402
import target  # noqa: E402

# In dependency order: a step reads only what the steps above it wrote.
STEPS = [
    "s01_structure",        # sessions, past classes and sections, streams
    "school_calendar",      # holidays and school functions, three sessions
    "s02_students",         # histories, former pupils, families, profiles
    "s05_school",           # school profile, settings, public website
    "s10_staff",            # staff profiles, joiners and leavers, departments, leave, staff attendance
    "s15_operations",       # transport, hostel, library
    "s20_admissions",       # enquiries, applications, campaigns, admission receipts
    "s30_academics",        # teaching history, exams and marks, report cards, homework, attendance, LMS
    "s40_student_life",     # conduct and health records, student leave, certificates, PTMs, documents
    "s50_fees",             # fee setup, invoices, payments, concessions, refunds, cheques
    "s55_payroll",          # pay scales, revisions, monthly payroll, loans
    "s60_finance",          # accounts, income and expenses, budgets, inventory, store, purchase orders
    "s70_comm",             # notices, notifications, messages, newsletters, front office
    "s90_finish",           # derived stores: ledger, analytics profiles, counters
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", help="comma-separated step names")
    args = ap.parse_args()
    target.check()
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set - the database superuser's URL (see scripts/seed/seed_all.sh)")
    url = url.replace("+asyncpg", "").replace("+psycopg", "")
    today = date.fromisoformat(os.environ["SEED_TODAY"]) if os.environ.get("SEED_TODAY") else date.today()
    steps = STEPS if not args.only else [s for s in STEPS if s in set(args.only.split(","))]
    with psycopg.connect(url, connect_timeout=15) as conn:
        for name in steps:
            started = _time.monotonic()
            if not (Path(__file__).resolve().parent / f"{name}.py").exists():
                print(f"  - {name:<20} (not written yet)")
                continue
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('app.bypass_rls', 'on', false)")
                ctx = Ctx(cur, today).load()
                importlib.import_module(name).run(ctx)
            conn.commit()
            summary = ", ".join(f"{k} {v}" for k, v in ctx.counts.items())
            print(f"  ✓ {name:<20} {_time.monotonic() - started:5.1f}s  {summary}")
    print(f"✓ {target.SCHOOL_NAME} history seeded")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
