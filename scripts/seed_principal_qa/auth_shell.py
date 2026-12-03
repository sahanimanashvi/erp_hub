"""QA fixtures for the auth / shell / dashboard / audit cases (group A).

Creates, idempotently:

* a second school ``QA-Auth Second School`` (slug ``qa-auth-second``);
* ``qa.principal.multi@example.com`` — principal at BOTH Green Valley and the
  second school (multi-school chooser, tenant isolation);
* ``qa.principal.other@example.com`` — principal at the second school ONLY
  (subdomain locking: not a member of ``green-valley``);
* one unread ``QA-`` notification per routed kind for the Green Valley
  principal (bell → module routing);
* one audit event with an action no icon mapping knows (``qa.unmapped.action``).

All logins use the password ``skolar123`` (bcrypt via skolar_common.security so
auth-service verifies them). Re-running never duplicates or overwrites non-QA rows.
"""
from __future__ import annotations

import os
import sys

import psycopg

# skolar_common lives in libs/py-common; the backend adds it to PYTHONPATH, a
# bare `.venv/bin/python -c` does not.
_LIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "libs", "py-common")
if _LIB not in sys.path:
    sys.path.insert(0, _LIB)
from skolar_common.security import hash_password  # noqa: E402

PASSWORD = "skolar123"
SECOND_SCHOOL_SLUG = "qa-auth-second"
SECOND_SCHOOL_NAME = "QA-Auth Second School"
MULTI_EMAIL = "qa.principal.multi@example.com"
OTHER_EMAIL = "qa.principal.other@example.com"
GV_PRINCIPAL_EMAIL = "principal@greenvalley.edu"

# kind -> (title, body). Kinds mirror NOTIFICATION_ROUTES in the principal Topbar.
NOTIFICATIONS = [
    ("homework", "QA-Homework submitted", "Class 8-A Science homework has 3 new submissions."),
    ("notice", "QA-Notice published", "Annual Day circular is live for parents."),
    ("fee", "QA-Fee received", "Rs 12,500 received against invoice INV-QA-1."),
    ("attendance", "QA-Attendance alert", "Class 6-B attendance fell below 80% today."),
    ("ptm", "QA-PTM scheduled", "Parent-teacher meeting on Friday, 10:00."),
    ("feedback", "QA-Teacher feedback", "New feedback for Meera Iyer from a parent."),
    ("leave", "QA-Leave request", "A staff leave request is awaiting approval."),
    ("exam", "QA-Exam timetable", "Term 2 exam timetable has been published."),
]

UNMAPPED_AUDIT_ACTION = "qa.unmapped.action"


def _upsert_user(cur: psycopg.Cursor, email: str, full_name: str) -> str:
    cur.execute(
        """
        INSERT INTO users (email, hashed_password, full_name, is_active, is_verified, is_superadmin, auth_provider)
        VALUES (%s, %s, %s, true, true, false, 'local')
        ON CONFLICT (email) DO UPDATE
            SET hashed_password = EXCLUDED.hashed_password, full_name = EXCLUDED.full_name,
                is_active = true, is_verified = true
        RETURNING id
        """,
        (email, hash_password(PASSWORD), full_name),
    )
    return str(cur.fetchone()[0])


def _ensure_membership(cur: psycopg.Cursor, user_id: str, school_id: str, role: str) -> None:
    cur.execute(
        """
        INSERT INTO memberships (user_id, school_id, role, status)
        VALUES (%s, %s, %s, 'active')
        ON CONFLICT (user_id, school_id, role) DO UPDATE SET status = 'active'
        """,
        (user_id, school_id, role),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        # --- second school ------------------------------------------------
        cur.execute("SELECT id FROM schools WHERE slug = %s", (SECOND_SCHOOL_SLUG,))
        row = cur.fetchone()
        if row:
            second_id = str(row[0])
        else:
            cur.execute(
                "INSERT INTO schools (name, slug, status, plan) VALUES (%s, %s, 'active', 'basic') RETURNING id",
                (SECOND_SCHOOL_NAME, SECOND_SCHOOL_SLUG),
            )
            second_id = str(cur.fetchone()[0])

        # --- logins + memberships -----------------------------------------
        multi_id = _upsert_user(cur, MULTI_EMAIL, "QA Multi-School Principal")
        _ensure_membership(cur, multi_id, school_id, "principal")
        _ensure_membership(cur, multi_id, second_id, "principal")

        other_id = _upsert_user(cur, OTHER_EMAIL, "QA Other-School Principal")
        _ensure_membership(cur, other_id, second_id, "principal")

        # --- bell notifications for the Green Valley principal ------------
        cur.execute("SELECT id FROM users WHERE email = %s", (GV_PRINCIPAL_EMAIL,))
        gv = cur.fetchone()
        if gv:
            gv_user_id = str(gv[0])
            for kind, title, body in NOTIFICATIONS:
                cur.execute(
                    "SELECT id FROM notifications WHERE school_id = %s AND user_id = %s AND kind = %s AND title = %s",
                    (school_id, gv_user_id, kind, title),
                )
                if cur.fetchone():
                    # Keep the fixture clickable on every run: a previous pass marked it read.
                    cur.execute(
                        "UPDATE notifications SET read_at = NULL WHERE school_id = %s AND user_id = %s AND kind = %s AND title = %s",
                        (school_id, gv_user_id, kind, title),
                    )
                    continue
                cur.execute(
                    """
                    INSERT INTO notifications (school_id, user_id, kind, title, body, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, now(), now())
                    """,
                    (school_id, gv_user_id, kind, title, body),
                )

            # --- audit event with an unmapped action ----------------------
            cur.execute(
                "SELECT id FROM audit_events WHERE school_id = %s AND action = %s",
                (school_id, UNMAPPED_AUDIT_ACTION),
            )
            if not cur.fetchone():
                cur.execute(
                    """
                    INSERT INTO audit_events (school_id, actor_user_id, action, entity_type, entity_id, summary, created_at)
                    VALUES (%s, %s, %s, 'qa_fixture', NULL, 'QA-unmapped audit action (no icon mapping)', now())
                    """,
                    (school_id, gv_user_id, UNMAPPED_AUDIT_ACTION),
                )
