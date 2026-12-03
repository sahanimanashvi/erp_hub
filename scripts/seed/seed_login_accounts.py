#!/usr/bin/env python
"""Seed every portal's demo login account — the one thing none of the data
seeders create.

Each frontend pre-fills a specific email/password on its login page and then runs
the REAL backend sign-in (see each portal's lib/auth.tsx). If the matching user
row does not exist, the portal returns 401 at "Signing in…". The super-admin
portal in particular expects superadmin@skolarbot.com, which no other script
seeds — so a fresh database can sign into every portal except that one.

This creates the accounts that are missing and the school membership each
scoped portal needs. Idempotent: keyed on users.email / the (user_id,
school_id, role) membership, so re-running updates rather than duplicates.

What it will NOT do any more (deploy.sh runs this on every production deploy):

* Touch an existing platform admin. It used to reset superadmin@skolarbot.com
  to the published demo password on every deploy, and the super-admin portal
  does not advertise that password — so production's most powerful login was
  re-opened with a known password each time. An existing super-admin is now
  left exactly as it is.
* Promote anyone. ``is_superadmin`` was copied onto whatever login held the
  address, so a person who registered superadmin@skolarbot.com first became a
  platform admin at the next deploy. An existing login that is not already a
  platform admin is never made one; the run says so and moves on.
* Create a platform admin with a known password in production
  (ENVIRONMENT=production, from the environment or backend/.env). There it is
  created only from SEED_SUPERADMIN_PASSWORD (12+ characters), else skipped.
* Reset a login some real school uses. The demo school's own logins are
  advertised on the portals' sign-in pages, so they are still put back to
  their demo password (a visitor may have changed it) — but only while the
  login belongs to the demo school alone and is not a platform admin.

    DATABASE_URL=postgresql://… ./scripts/seed/seed_login_accounts.py

Passwords hash with the app's own bcrypt scheme (skolar_common.security), so the
rows read back correctly through auth-service verify_password.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg
from skolar_common.security import hash_password

sys.path.insert(0, str(Path(__file__).resolve().parent / "history"))
import target  # noqa: E402 - which school, and the test logins' password

SCHOOL_SLUG = target.SCHOOL_SLUG
SCHOOL_NAME = target.SCHOOL_NAME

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
# Filling a school that has its own principal (target.py): their login is
# theirs, so the seeds' principal is not made; and every test login takes
# SEED_LOGIN_PASSWORD when it is set. The platform admin's is never touched.
if target.REAL_PRINCIPAL:
    ACCOUNTS = [a for a in ACCOUNTS if a[4] != "principal"]
ACCOUNTS = [(e, pw if sup else target.login_password(pw), n, sup, r) for e, pw, n, sup, r in ACCOUNTS]



def _environment() -> str:
    """ENVIRONMENT as the app sees it: the process environment, else backend/.env
    (deploy.sh passes only the database URL, and the app reads that file)."""
    value = os.environ.get("ENVIRONMENT")
    if not value:
        env_file = Path(__file__).resolve().parents[2] / "backend" / ".env"
        try:
            for line in env_file.read_text(encoding="utf-8").splitlines():
                key, _, val = line.partition("=")
                if key.strip() == "ENVIRONMENT":
                    value = val.strip().strip("'\"")
        except OSError:
            value = ""
    return (value or "development").lower()


def _has_column(cur, table: str, column: str) -> bool:
    cur.execute(
        "SELECT 1 FROM information_schema.columns WHERE table_name = %s AND column_name = %s",
        (table, column),
    )
    return cur.fetchone() is not None


def _ensure_login(cur, *, email, password, full_name, is_super, school_id, production, owner_col):
    """The login for one seeded account: (user_id, what was done) or (None, why not)."""
    cur.execute("SELECT id, is_superadmin FROM users WHERE lower(email) = %s", (email,))
    found = cur.fetchone()

    if found is None:
        if is_super and production:
            password = os.environ.get("SEED_SUPERADMIN_PASSWORD") or ""
            if len(password) < 12:
                return None, ("skipped: no platform admin is created in production without "
                              "SEED_SUPERADMIN_PASSWORD (12+ characters)")
        owner = None if is_super else school_id
        cols = ("email, hashed_password, full_name, is_active, is_verified, is_superadmin, "
                "auth_provider")
        vals = "%s, %s, %s, true, true, %s, 'local'"
        args = [email, hash_password(password), full_name, is_super]
        if owner_col:
            cols += ", managed_by_school_id"
            vals += ", %s"
            args.append(owner)
        cur.execute(
            f"INSERT INTO users ({cols}) VALUES ({vals}) "
            "ON CONFLICT (email) DO NOTHING RETURNING id",
            args,
        )
        row = cur.fetchone()
        if row is None:  # made between the look-up and the insert: treat as existing
            return _ensure_login(cur, email=email, password=password, full_name=full_name,
                                 is_super=is_super, school_id=school_id,
                                 production=production, owner_col=owner_col)
        return row[0], "created"

    user_id, was_super = found
    if is_super:
        if not was_super:
            return None, ("skipped: this address belongs to a login that is not a "
                          "platform admin; not promoted")
        return user_id, "exists, left as it is"
    if was_super:
        return None, "skipped: this address is a platform admin; not changed"

    # A demo-school login: put its advertised password back, but only while
    # the demo school is the only one using it.
    cur.execute(
        "SELECT count(*) FROM memberships WHERE user_id = %s AND school_id <> %s",
        (user_id, school_id),
    )
    if cur.fetchone()[0]:
        # Someone else's login at that address: not reset, and not given a
        # seat in the demo school either.
        return None, "skipped: this address is used by another school; left as it is"
    cur.execute(
        "UPDATE users SET hashed_password = %s, is_active = true, is_verified = true WHERE id = %s",
        (hash_password(password), user_id),
    )
    return user_id, "demo password restored"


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

    target.check()
    with psycopg.connect(url) as conn:
        with conn.cursor() as cur:
            if SCHOOL_SLUG != target.DEFAULT_SLUG:
                # A school that already exists: made in the super admin console,
                # never here (a mistyped code must not start a new school).
                cur.execute("SELECT id FROM schools WHERE slug = %s", (SCHOOL_SLUG,))
                row = cur.fetchone()
                if row is None:
                    sys.exit(f"no school '{SCHOOL_SLUG}': create it in the super admin console first")
                cur.execute(
                    """SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
                        WHERE m.school_id = %s AND lower(u.email) = %s AND m.role = 'principal'""",
                    (row[0], target.PRINCIPAL_EMAIL),
                )
                if cur.fetchone() is None:
                    sys.exit(f"{target.PRINCIPAL_EMAIL} is not a principal of '{SCHOOL_SLUG}'")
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

            production = _environment() == "production"
            owner_col = _has_column(cur, "users", "managed_by_school_id")
            for email, password, full_name, is_super, role in ACCOUNTS:
                user_id, note = _ensure_login(
                    cur, email=email.lower(), password=password, full_name=full_name,
                    is_super=is_super, school_id=school_id, production=production,
                    owner_col=owner_col,
                )
                if user_id is None:
                    print(f"  - {email:<30} {note}")
                    continue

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
                print(f"  ✓ {email:<30} [{tag}] {note}{extra}")

        conn.commit()

    print(f"\n✓ {len(ACCOUNTS)} login accounts seeded into '{SCHOOL_SLUG}'.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
