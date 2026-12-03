"""A student's sign-in follows their status.

Marking a student Inactive (after a TC, or because they have left) changed the
student row and nothing else, so the child could still sign in and use the
student portal (XP-079): sign-in refuses only a disabled user, and the student's
membership of the school stayed active.

The membership is what lets a login into a school's data: the context switch that
mints a school-scoped token refuses any membership that is not ``active``. So a
student who is not active has their student membership set to ``inactive``, and
marking them active again sets it back. The login itself, its other memberships
(a parent who is also a pupil, another school) and the student's records are
untouched. A session already open ends when its access token next renews, since
the renewal re-runs the context switch.

``inactive`` rather than ``suspended``: ``suspended`` is what a principal's own
Disable Access and a staff leaving write, and the sign-in hub reads it as "your
school is suspended". A status of its own means marking a student active again
restores only what marking them inactive took away, never a login the school
disabled for another reason, and the hub tells the child "This account has no
active enrollment."
"""

from __future__ import annotations

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

# The membership status written for a student who is not active.
STUDENT_INACTIVE = "inactive"


def membership_status_for(student_status: str | None) -> str:
    """What a student's membership should say for this student status."""
    return "active" if (student_status or "active") == "active" else STUDENT_INACTIVE


async def sync_student_access(
    db: AsyncSession, *, school_id: str | uuid.UUID, user_id: str | uuid.UUID | None, student_status: str | None
) -> int:
    """Open or close a student's sign-in to this school to match their status.

    Returns how many memberships changed (0 or 1)."""
    if not user_id:
        return 0
    want = membership_status_for(student_status)
    was = STUDENT_INACTIVE if want == "active" else "active"
    res = await db.execute(text(
        "UPDATE memberships SET status = :want, updated_at = now() "
        "WHERE user_id = CAST(:u AS uuid) AND school_id = CAST(:sch AS uuid) "
        "AND role = 'student' AND status = :was"
    ), {"want": want, "was": was, "u": str(user_id), "sch": str(school_id)})
    return res.rowcount or 0
