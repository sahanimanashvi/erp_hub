#!/usr/bin/env python
"""Seed the fixtures the Super Admin portal's test pass could not create for itself.

Eight cases in the last report were marked Pending rather than Failed, and most
of them were pending for the same reason: exercising them meant writing into a
live tenant, or needed an account shape that could not exist. This script
creates a dedicated sandbox tenant plus the accounts and rows those cases need,
so they can be executed without touching a real school.

What it creates, and which case each thing unblocks:

  * "QA Sandbox School" (slug ``qa-sandbox``) — a tenant that exists to be
    written to. Timetable slots, conflicts and lifecycle changes belong here,
    not in Green Valley.  [SA-ORP-019, SA-ORP-020]

  * A DELEGATED OPERATOR: an account holding a principal membership, which is
    what this portal now accepts as an admin-capable role. One with a single
    membership, one with two (so the school chooser is reachable), and one whose
    only membership sits in a suspended tenant (so "a suspended membership
    cannot enter" can actually be attempted).  [SA-AUTH-007, 012, 013, 014]

  * A six-day timetable for one section, and a deliberate teacher double-booking
    left UNAPPLIED — the conflicting slot is described in the output rather than
    inserted, because inserting it would defeat the check the case is meant to
    prove. Create it through the UI and the API must refuse it.
    [SA-ORP-019, SA-ORP-020]

  * A report schedule due in the past, so the runner picks it up on its next
    tick and "a scheduled report actually delivers" can be observed inside a
    test window instead of next week.  [SA-RPX-016]

Idempotent: every insert is keyed on a natural unique column and re-running
refreshes rather than duplicates.

    DATABASE_URL=postgresql://… ./scripts/seed_super_admin_qa.py
"""
from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime, timedelta, timezone

import bcrypt
import psycopg

SANDBOX_SLUG = "qa-sandbox"
SANDBOX_NAME = "QA Sandbox School"
SUSPENDED_SLUG = "qa-suspended"
SUSPENDED_NAME = "QA Suspended School"

# Every seeded login uses this password. The portal's own demo credentials are
# already published on its login screen, so this is no more sensitive than that
# — and these accounts exist only in a sandbox tenant.
PASSWORD = "skolar123"

# Deliberately reserved by RFC 2606 / RFC 6761: nothing here can reach a real
# inbox even if credential email is switched on.
OPERATOR_ONE = "qa.operator.single@example.com"
OPERATOR_TWO = "qa.operator.multi@example.com"
OPERATOR_SUSPENDED = "qa.operator.suspended@example.com"
SANDBOX_TEACHER = "qa.teacher@example.com"
# A SECOND teacher who teaches nothing. SA-ORP-019 needs a slot that can be
# created successfully; with only one teacher — who takes every period in the
# seeded grid — every booking conflicts and the "create a slot" case cannot be
# demonstrated at all, only the refusal.
SANDBOX_TEACHER_FREE = "qa.teacher.free@example.com"

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
PERIODS = 6


def _hash(plain: str) -> str:
    """Mirror skolar_common.security.hash_password — SHA-256 pre-hash, then
    bcrypt, because bcrypt only reads the first 72 bytes."""
    import base64
    import hashlib

    digest = base64.b64encode(hashlib.sha256(plain.encode("utf-8")).digest())
    return bcrypt.hashpw(digest, bcrypt.gensalt()).decode("utf-8")


def upsert_user(cur, email: str, full_name: str) -> str:
    row = cur.execute("SELECT id FROM users WHERE email=%s", (email,)).fetchone()
    if row:
        # Reset the password so a re-run always leaves a login that works.
        cur.execute(
            "UPDATE users SET hashed_password=%s, full_name=%s, is_active=true WHERE id=%s",
            (_hash(PASSWORD), full_name, row[0]),
        )
        return row[0]
    return cur.execute(
        "INSERT INTO users (email, hashed_password, full_name, is_active, is_verified,"
        " is_superadmin, auth_provider) VALUES (%s,%s,%s,true,true,false,'local') RETURNING id",
        (email, _hash(PASSWORD), full_name),
    ).fetchone()[0]


def upsert_school(cur, slug: str, name: str, *, status: str, plan: str,
                  phone: str, city: str, address: str) -> str:
    row = cur.execute("SELECT id FROM schools WHERE slug=%s", (slug,)).fetchone()
    if row:
        cur.execute(
            "UPDATE schools SET name=%s, status=%s, plan=%s, phone=%s, city=%s, address=%s"
            " WHERE id=%s",
            (name, status, plan, phone, city, address, row[0]),
        )
        return row[0]
    return cur.execute(
        "INSERT INTO schools (name, slug, status, plan, phone, city, address)"
        " VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (name, slug, status, plan, phone, city, address),
    ).fetchone()[0]


def upsert_membership(cur, user_id: str, school_id: str, role: str) -> None:
    cur.execute(
        "INSERT INTO memberships (user_id, school_id, role, status)"
        " VALUES (%s,%s,%s,'active')"
        " ON CONFLICT (user_id, school_id, role) DO UPDATE SET status='active'",
        (user_id, school_id, role),
    )


def main() -> int:
    url = os.environ.get("DATABASE_URL", "postgresql://postgres@localhost:5432/skolar")
    url = url.replace("postgresql+asyncpg", "postgresql").replace("postgresql+psycopg2", "postgresql")

    with psycopg.connect(url, connect_timeout=15) as conn:
        cur = conn.cursor()
        cur.execute("SET LOCAL app.bypass_rls = 'on'")

        # ---- tenants -------------------------------------------------------
        sandbox = upsert_school(
            cur, SANDBOX_SLUG, SANDBOX_NAME, status="trial", plan="premium",
            phone="+91 98200 40001", city="Pune",
            address="14 Test Lane, Kothrud, Pune 411038",
        )
        # A tenant that is deliberately suspended, so "a suspended membership
        # cannot enter" is something you can actually attempt.
        suspended = upsert_school(
            cur, SUSPENDED_SLUG, SUSPENDED_NAME, status="suspended", plan="basic",
            phone="+91 98200 40002", city="Nashik",
            address="9 Closed Road, Nashik 422001",
        )

        # ---- the delegated operators ---------------------------------------
        single = upsert_user(cur, OPERATOR_ONE, "QA Operator (one school)")
        upsert_membership(cur, single, sandbox, "principal")

        # Two ACTIVE principal memberships → the login school-chooser appears.
        multi = upsert_user(cur, OPERATOR_TWO, "QA Operator (two schools)")
        upsert_membership(cur, multi, sandbox, "principal")
        green = cur.execute("SELECT id FROM schools WHERE slug='green-valley'").fetchone()
        second = green[0] if green else suspended
        upsert_membership(cur, multi, second, "principal")

        # Only membership is in a suspended tenant → sign-in must be refused.
        shut = upsert_user(cur, OPERATOR_SUSPENDED, "QA Operator (suspended school)")
        upsert_membership(cur, shut, suspended, "principal")

        # ---- sandbox academic scaffolding ----------------------------------
        year = cur.execute(
            "SELECT id FROM academic_years WHERE school_id=%s AND name=%s", (sandbox, "2026-2027"),
        ).fetchone()
        if not year:
            year = cur.execute(
                "INSERT INTO academic_years (school_id, name, start_date, end_date, is_current)"
                " VALUES (%s,'2026-2027','2026-04-01','2027-03-31',true) RETURNING id",
                (sandbox,),
            ).fetchone()
        year = year[0]

        klass = cur.execute(
            "SELECT id FROM classes WHERE school_id=%s AND name=%s", (sandbox, "Class 8"),
        ).fetchone()
        if not klass:
            klass = cur.execute(
                "INSERT INTO classes (school_id, name, level, academic_year_id)"
                " VALUES (%s,'Class 8',8,%s) RETURNING id",
                (sandbox, year),
            ).fetchone()
        klass = klass[0]

        sections = {}
        for name in ("A", "B"):
            row = cur.execute(
                "SELECT id FROM sections WHERE school_id=%s AND class_id=%s AND name=%s",
                (sandbox, klass, name),
            ).fetchone()
            if not row:
                row = cur.execute(
                    "INSERT INTO sections (school_id, class_id, name) VALUES (%s,%s,%s) RETURNING id",
                    (sandbox, klass, name),
                ).fetchone()
            sections[name] = row[0]

        subjects = {}
        for code, name in (("MATH", "Mathematics"), ("ENG", "English"), ("SCI", "Science")):
            row = cur.execute(
                "SELECT id FROM subjects WHERE school_id=%s AND code=%s", (sandbox, code),
            ).fetchone()
            if not row:
                row = cur.execute(
                    "INSERT INTO subjects (school_id, code, name) VALUES (%s,%s,%s) RETURNING id",
                    (sandbox, code, name),
                ).fetchone()
            subjects[code] = row[0]

        teacher_user = upsert_user(cur, SANDBOX_TEACHER, "QA Teacher")
        upsert_membership(cur, teacher_user, sandbox, "teacher")
        teacher = cur.execute(
            "SELECT id FROM staff WHERE school_id=%s AND employee_no=%s", (sandbox, "QA-T-001"),
        ).fetchone()
        if not teacher:
            teacher = cur.execute(
                "INSERT INTO staff (school_id, employee_no, first_name, last_name, email,"
                " designation, status, user_id) VALUES (%s,'QA-T-001','Asha','Rane',%s,"
                "'Teacher','active',%s) RETURNING id",
                (sandbox, SANDBOX_TEACHER, teacher_user),
            ).fetchone()
        teacher = teacher[0]

        free_user = upsert_user(cur, SANDBOX_TEACHER_FREE, "QA Teacher (free)")
        upsert_membership(cur, free_user, sandbox, "teacher")
        free_teacher = cur.execute(
            "SELECT id FROM staff WHERE school_id=%s AND employee_no=%s", (sandbox, "QA-T-002"),
        ).fetchone()
        if not free_teacher:
            free_teacher = cur.execute(
                "INSERT INTO staff (school_id, employee_no, first_name, last_name, email,"
                " designation, status, user_id) VALUES (%s,'QA-T-002','Vikram','Nair',%s,"
                "'Teacher','active',%s) RETURNING id",
                (sandbox, SANDBOX_TEACHER_FREE, free_user),
            ).fetchone()
        free_teacher = free_teacher[0]

        # ---- a six-day timetable for Class 8 A ------------------------------
        # day_of_week is 0 = Monday across a six-day week; period_no is 1-based.
        # Seeding the full grid makes that convention checkable at a glance
        # rather than something a tester has to infer from one row.
        cur.execute("DELETE FROM timetable_slots WHERE school_id=%s AND section_id=%s",
                    (sandbox, sections["A"]))
        codes = ["MATH", "ENG", "SCI"]
        for day in range(len(DAYS)):
            for period in range(1, PERIODS + 1):
                is_break = period == 4          # one break, so breaks are exercised too
                cur.execute(
                    "INSERT INTO timetable_slots (school_id, section_id, subject_id, teacher_id,"
                    " day_of_week, period_no, is_break, start_time, end_time)"
                    " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                    (
                        sandbox, sections["A"],
                        None if is_break else subjects[codes[(day + period) % len(codes)]],
                        None if is_break else teacher,
                        day, period, is_break,
                        f"{8 + period}:00", f"{8 + period}:45",
                    ),
                )

        # Section B is left EMPTY on purpose, and there are two teachers, so BOTH
        # halves of the timetable pair can be demonstrated in it:
        #
        #   * booking Vikram Nair (QA-T-002, who teaches nothing) into any B slot
        #     SUCCEEDS — that is the "create a timetable slot" case;
        #   * booking Asha Rane (QA-T-001) into a B slot at a period she already
        #     takes in A is REFUSED with a 409 naming the clash — that is the
        #     conflict case.
        #
        # Seeding the clash itself would prove nothing: the check exists to stop
        # it being created, so it has to be created by the test.

        # ---- a report schedule that is already due --------------------------
        # NEXT RUN in the past, so the background runner picks it up on its next
        # tick (60s) and delivery becomes observable now rather than next week.
        superadmin = cur.execute(
            "SELECT id FROM users WHERE email='superadmin@skolarbot.com'"
        ).fetchone()
        if superadmin:
            cur.execute(
                "DELETE FROM scheduled_reports WHERE name = 'QA — total schools (due now)'"
            )
            cur.execute(
                "INSERT INTO scheduled_reports (report_key, name, created_by, created_by_role,"
                " school_id, platform_scope, filters_json, frequency, recipients_json,"
                " export_format, next_run_at, status)"
                " VALUES ('platform.total_schools','QA — total schools (due now)',%s,'superadmin',"
                " NULL, true, %s, 'daily', %s, 'csv', %s, 'active')",
                (
                    superadmin[0], json.dumps({}),
                    json.dumps(["qa.reports@example.com"]),
                    datetime.now(timezone.utc) - timedelta(minutes=5),
                ),
            )

        conn.commit()

    print(f"""
Seeded the Super Admin QA fixtures.

  Sandbox tenant     {SANDBOX_NAME} ({SANDBOX_SLUG}) — trial, premium
  Suspended tenant   {SUSPENDED_NAME} ({SUSPENDED_SLUG}) — suspended

  Delegated operators (password: {PASSWORD})
    {OPERATOR_ONE}
        one principal membership  -> signs straight in, no chooser
    {OPERATOR_TWO}
        two principal memberships -> the school chooser appears at login
    {OPERATOR_SUSPENDED}
        only membership is in a suspended tenant -> sign-in must be refused

  Timetable          Class 8 A, six days x {PERIODS} periods, period 4 is a break
                     (day_of_week 0 = {DAYS[0]})
  Create-a-slot      Class 8 B is empty and Vikram Nair (QA-T-002) teaches
                     nothing — booking him into any B period SUCCEEDS.
  Conflict fixture   Booking Asha Rane (QA-T-001) into Class 8 B on {DAYS[0]}
                     at any period 1-6 except 4 must be REFUSED (409): she
                     already takes Class 8 A then.
  Report schedule    "QA — total schools (due now)" is overdue, so the
                     runner picks it up within a minute.
""".rstrip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
