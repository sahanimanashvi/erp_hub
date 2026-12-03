#!/usr/bin/env python
"""Seed every portal's demo login account — the one thing none of the data
seeders create.

Each frontend pre-fills a specific email/password on its login page and then runs
the REAL backend sign-in (see each portal's lib/auth.tsx). If the matching user
row does not exist, the portal returns 401 at "Signing in…". The super-admin
portal in particular expects superadmin@skolarbot.com, which no other script
seeds — so a fresh database can sign into every portal except that one.

This creates (or repairs) all six accounts, their passwords, the super-admin
flag, and the school membership each scoped portal needs. Idempotent: keyed on
users.email / the (user_id, school_id, role) membership, so re-running updates
rather than duplicates.

    DATABASE_URL=postgresql://… ./scripts/seed/seed_login_accounts.py

Passwords hash with the app's own bcrypt scheme (skolar_common.security), so the
rows read back correctly through auth-service verify_password.
"""
from __future__ import annotations

import os
import sys

import psycopg
from skolar_common.security import hash_password

SCHOOL_SLUG = "green-valley"
SCHOOL_NAME = "Green Valley School"

# Mirror of each portal's DEMO_EMAIL / DEMO_PASSWORD in frontend/<portal>/lib/auth.tsx
# and app/login/page.tsx. Keep in sync if a portal changes its demo credentials.
#   (email, password, full_name, is_superadmin, role_or_None)
# role None  -> platform account, no school membership (super-admin).
# role set   -> membership in green-valley with that role.
ACCOUNTS = [
    ("superadmin@skolarbot.com", "skolar123",  "Platform Super Admin",  True,  None),
    ("principal@greenvalley.edu", "skolar123",  "Sunanda Rao",           False, "principal"),
    ("teacher@demo.skolarbot.com", "skolar123",   "Kavitha Raman",        False, "teacher"),
    ("parent@demo.skolarbot.com",  "skolar123",   "Sanjay Agarwal",       False, "parent"),
    ("student@demo.skolarbot.com", "skolar123",   "Abhinav Agarwal",      False, "student"),
    ("student@greenvalley.edu",    "skolar123",  "Janvi Thakur",          False, "student"),
    # Per-employee staff logins. These are the credentials the principal portal
    # shows under the key icon in Employee Search (staff.profile.initialPassword),
    # so seeding them keeps "what the office can read out" and "what actually
    # signs in" the same after a rebuild.
    ("meera.iyer@greenvalley.edu",  "skolar123",   "Meera Iyer",           False, "teacher"),
    ("rohit.menon@greenvalley.edu", "Maple@9042",  "Rohit Menon",          False, "teacher"),
]



def _link_student(cur, school_id, user_id) -> str | None:
    """Point a student login at a real pupil, and return who.

    Idempotent and non-destructive: an account already linked keeps the pupil
    it has, and a pupil already claimed by another login is never taken. The
    pick is ordered by how much the portal would have to show — attendance
    first, then homework in their section — so the demo opens on a full
    dashboard rather than a correct but empty one.
    """
    cur.execute("SELECT id, first_name FROM students WHERE user_id = %s LIMIT 1", (user_id,))
    if (row := cur.fetchone()) is not None:
        return row[1]

    cur.execute(
        """
        SELECT s.id,
               TRIM(s.first_name || ' ' || COALESCE(s.last_name, '')) AS name,
               (SELECT count(*) FROM attendance a
                 WHERE a.person_type = 'student' AND a.person_id = s.id) AS att,
               (SELECT count(*) FROM homework_tasks h
                 WHERE h.section_id = s.section_id) AS hw
          FROM students s
         WHERE s.school_id = %s AND s.user_id IS NULL AND s.section_id IS NOT NULL
         ORDER BY att DESC, hw DESC, s.created_at
         LIMIT 1
        """,
        (school_id,),
    )
    row = cur.fetchone()
    if row is None:
        return None
    student_id, name, att, hw = row
    cur.execute("UPDATE students SET user_id = %s WHERE id = %s", (user_id, student_id))
    return f"{name} ({att} attendance, {hw} homework)"


def main() -> int:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set — run via scripts/seed/seed_all.sh, or export it first.")
    # psycopg (sync) speaks plain libpq — strip any async driver suffix.
    url = url.replace("+asyncpg", "").replace("+psycopg", "")

    with psycopg.connect(url) as conn:
        with conn.cursor() as cur:
            # School the scoped portals live under (also seeded by the data
            # scripts; upsert so order does not matter).
            cur.execute(
                """
                INSERT INTO schools (name, slug, status, plan)
                VALUES (%s, %s, 'active', 'premium')
                ON CONFLICT (slug) DO UPDATE
                    SET status = 'active', name = EXCLUDED.name
                RETURNING id
                """,
                (SCHOOL_NAME, SCHOOL_SLUG),
            )
            school_id = cur.fetchone()[0]

            for email, password, full_name, is_super, role in ACCOUNTS:
                cur.execute(
                    """
                    INSERT INTO users
                        (email, hashed_password, full_name, is_active, is_verified,
                         is_superadmin, auth_provider)
                    VALUES (%s, %s, %s, true, true, %s, 'local')
                    ON CONFLICT (email) DO UPDATE
                        -- full_name is left alone: a linked login shows the name of the
                        -- staff member, pupil or parent it belongs to (history/s90_finish.py).
                        SET hashed_password = EXCLUDED.hashed_password,
                            is_active       = true,
                            is_verified     = true,
                            is_superadmin   = EXCLUDED.is_superadmin
                    RETURNING id
                    """,
                    (email.lower(), hash_password(password), full_name, is_super),
                )
                user_id = cur.fetchone()[0]

                if role is not None:
                    cur.execute(
                        """
                        INSERT INTO memberships (user_id, school_id, role, status)
                        VALUES (%s, %s, %s, 'active')
                        ON CONFLICT (user_id, school_id, role)
                            DO UPDATE SET status = 'active'
                        """,
                        (user_id, school_id, role),
                    )

                # A student login has to BE a student, not merely have the
                # role. Every /api/erp/*/mine endpoint answers from
                # students.user_id, so an account with no student row behind it
                # reads as a pupil with no homework, no attendance and no
                # exams — which is exactly how the app's demo probe reads an
                # empty portal, so the Student tile hid itself from the demo
                # and there was no way into the student portal at all.
                #
                # Linked to a student who HAS those rows, not just any free
                # one: the point of the demo is a portal with something in it.
                if role == "student":
                    linked = _link_student(cur, school_id, user_id)
                else:
                    linked = None

                tag = "superadmin" if is_super else (role or "—")
                extra = f" → {linked}" if linked else ""
                print(f"  ✓ {email:<30} [{tag}]{extra}")

        conn.commit()

    print(f"\n✓ {len(ACCOUNTS)} login accounts seeded into '{SCHOOL_SLUG}'.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
