"""What each portal's pages ask the backend for, per role.

A page can be served (test_portal_pages.py) and still be empty or broken,
because the data behind it 403s or 404s. These are the reads each portal
depends on, made with that role's OWN scoped token — so they cover the thing
most likely to rot: a route that quietly stops being allowed for the role that
needs it, or is allowed for a role that should never see it.

Grouped by the module a failure belongs to, so the report reads
"student / Library / GET /api/erp/lib/mine -> 403" rather than naming a path
with no home.

These assert a RESPONSE, not rows. Which rows come back depends on which
database is behind the API — the local one at 127.0.0.1:5433 is seeded thinly —
and a test that demands data fails for the wrong reason on a fresh checkout.
"""

from __future__ import annotations

import pytest

# (role, module, path) — the read that module's page makes first.
READS: list[tuple[str, str, str]] = [
    # ── Principal: the write-access ERP ────────────────────────────────────
    ("principal", "Identity", "/api/auth/me"),
    ("principal", "Students", "/api/erp/students?limit=5"),
    ("principal", "Staff", "/api/erp/staff?limit=5"),
    ("principal", "Class management", "/api/erp/classes"),
    ("principal", "Class management", "/api/erp/sections"),
    ("principal", "Class management", "/api/erp/subjects"),
    ("principal", "Academic years", "/api/erp/academic-years"),
    ("principal", "Exams", "/api/erp/exams?limit=5"),
    ("principal", "Homework", "/api/erp/homework?limit=5"),
    ("principal", "Fees", "/api/payments/invoices?limit=5"),
    ("principal", "Fees", "/api/payments/fee-items"),
    ("principal", "Admissions", "/api/erp/admissions?limit=5"),
    ("principal", "Certificates", "/api/erp/certificates?limit=5"),
    ("principal", "Library", "/api/erp/lib/books?limit=5"),
    ("principal", "Transport", "/api/erp/transport/routes"),
    ("principal", "Guardians", "/api/erp/guardians?limit=5"),
    # kind is REQUIRED (achievement|behaviour|discipline|medical|healthcare|
    # activity); without it the endpoint 422s, so a bare call tests nothing.
    ("principal", "Student records", "/api/erp/student-records?kind=behaviour&limit=5"),
    ("principal", "Student records", "/api/erp/student-records?kind=medical&limit=5"),
    ("principal", "Audit log", "/api/erp/audit?limit=5"),
    ("principal", "Holidays", "/api/erp/holidays"),
    ("principal", "Announcements", "/api/comm/announcements?limit=5"),
    ("principal", "HR", "/api/erp/hr/leave?limit=5"),
    ("principal", "Houses", "/api/erp/houses"),

    # ── Staff ──────────────────────────────────────────────────────────────
    ("teacher", "Identity", "/api/auth/me"),
    ("teacher", "Timetable", "/api/erp/timetable/mine"),
    ("teacher", "Homework", "/api/erp/homework?limit=5"),
    ("teacher", "Exams", "/api/erp/exams?limit=5"),
    ("teacher", "Courses", "/api/lms/courses"),
    ("teacher", "Leave", "/api/erp/hr/leave/mine"),
    ("teacher", "Payslips", "/api/erp/hr/payroll/payslips/mine"),
    ("teacher", "Library", "/api/erp/lib/loans?limit=5"),
    ("teacher", "Announcements", "/api/comm/announcements?limit=5"),
    ("teacher", "Online classes", "/api/erp/online-classes"),

    # ── Student: everything scoped to the one signed in ────────────────────
    ("student", "Identity", "/api/auth/me"),
    ("student", "Attendance", "/api/erp/attendance/mine"),
    ("student", "Exams", "/api/erp/exams/mine"),
    ("student", "Library", "/api/erp/lib/mine"),
    ("student", "Study material", "/api/erp/course-materials/mine"),
    ("student", "Transport", "/api/erp/transport/mine"),
    ("student", "Fees", "/api/payments/invoices/me"),
    ("student", "Grades", "/api/lms/my-grades"),
    ("student", "Announcements", "/api/comm/announcements?limit=5"),

    # ── Parent: scoped to their children ───────────────────────────────────
    ("parent", "Identity", "/api/auth/me"),
    ("parent", "My children", "/api/erp/guardians/me/children"),
    ("parent", "Fees", "/api/payments/invoices/me"),
    ("parent", "Meetings", "/api/erp/ptm/meetings/mine"),
    ("parent", "Announcements", "/api/comm/announcements?limit=5"),
    ("parent", "Holidays", "/api/erp/holidays"),
]


@pytest.mark.parametrize(
    "role,module,path",
    READS,
    ids=[f"{role}:{module}:{path.split('?')[0]}" for role, module, path in READS],
)
def test_portal_read(api, role: str, module: str, path: str) -> None:
    status, body = api(role, path)
    assert status == 200, f"{role} / {module} / GET {path} -> {status}  {str(body)[:200]}"


# ── Scoping: the half of authorisation that silence hides ──────────────────
#
# Every test above passes if the backend hands everything to everyone. These
# are the reads each role must NOT be able to make, and they are the ones worth
# having: a leak does not raise, it just quietly answers.
FORBIDDEN: list[tuple[str, str, str]] = [
    ("student", "the whole student roll", "/api/erp/students?limit=5"),
    ("student", "the staff directory", "/api/erp/staff?limit=5"),
    ("student", "the audit log", "/api/erp/audit?limit=5"),
    ("parent", "the whole student roll", "/api/erp/students?limit=5"),
    ("parent", "the staff directory", "/api/erp/staff?limit=5"),
    ("parent", "the audit log", "/api/erp/audit?limit=5"),
    ("teacher", "the audit log", "/api/erp/audit?limit=5"),
    ("teacher", "payroll runs for everyone", "/api/erp/hr/payroll/runs"),
]


@pytest.mark.parametrize(
    "role,what,path",
    FORBIDDEN,
    ids=[f"{role}:denied:{what.replace(' ', '-')}" for role, what, path in FORBIDDEN],
)
def test_role_cannot_read(api, role: str, what: str, path: str) -> None:
    status, body = api(role, path)
    assert status in (401, 403, 404), (
        f"a {role} could read {what} — GET {path} -> {status}. "
        f"{str(body)[:160]}"
    )


def test_a_student_sees_only_their_own_invoices(api) -> None:
    """The scoping that a status code cannot show.

    /api/payments/invoices answers 200 for a student, so it looked like a leak
    until it was measured against a database that actually has invoices: the
    student got 1 row and the principal 364 from the same URL. The endpoint is
    row-scoped by role rather than closed to the role, and that is fine — but
    it means "did it 403?" is the wrong question here. This asks the right one.

    Skipped when there is nothing to compare: on a thinly seeded database both
    are 0, and 0 == 0 would pass while proving nothing.
    """
    s_status, student = api("student", "/api/payments/invoices?limit=5")
    p_status, principal = api("principal", "/api/payments/invoices?limit=5")
    assert s_status == 200 and p_status == 200

    def total(body) -> int:
        return body.get("meta", {}).get("total", len(body.get("items", []))) if isinstance(body, dict) else len(body)

    school_wide, mine = total(principal), total(student)
    if school_wide == 0:
        pytest.skip("no invoices in this database — nothing to compare against")
    assert mine < school_wide, (
        f"a student saw {mine} invoices and the school has {school_wide} — "
        f"the same number means the list is not scoped to them"
    )

    _, own = api("student", "/api/payments/invoices/me")
    assert total(own) == mine, (
        "the general invoice list and the student's own list disagree, so one "
        "of them is scoped differently than it appears"
    )
