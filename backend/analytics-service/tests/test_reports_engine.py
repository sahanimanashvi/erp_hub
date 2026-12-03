"""Report engine: distinct reports, honest live flags, and working filters.

Three things this pins down, each of which the engine used to get wrong:

* A handler is chosen by *category*. Most handlers ignored which report in the
  category had been asked for, so 31 reports across five categories returned a
  byte-identical body under distinct titles — every one flagged ``live``.
* Some of those bodies were invented: homework "Submitted" was ``assigned *
  0.72``, staff "Present Today" was ``total * 0.93``, academic "Pass Percentage"
  was ``average + 12``, and Grade Distribution was a hardcoded constant.
* No handler ever read ``ctx["filters"]``, so every filter the UI offered was
  inert while ``filtersApplied`` echoed it back as though it had been used.
"""

from __future__ import annotations

import json
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import aggregator  # noqa: E402
from app.reports import engine  # noqa: E402
from app.reports.catalog import (  # noqa: E402
    CATEGORIES,
    HONORED_BY_REPORT,
    HONORED_FILTERS,
    REPORTS,
    catalog_for,
    get_report,
    honored_filters,
)

# ---------------------------------------------------------------------------
# Stubs built from the services' real response schemas
# ---------------------------------------------------------------------------
# These used to be written from what the engine wanted rather than what the
# services return — the activity rows carried an ``actor_role`` and an
# ``ip_address``, so two security reports filtered on a field that does not
# exist and the whole suite passed green while they returned nothing in
# production. ``Row`` closes that hole: reading a key the real schema does not
# define is an error here, not a silent ``None``.

class Row(dict):
    """A service response row that knows which fields its schema defines."""

    def __init__(self, fields: frozenset[str], values: dict):
        assert set(values) <= fields, f"stub invented {sorted(set(values) - fields)}"
        super().__init__(values)
        self._fields = fields

    def get(self, key, default=None):
        if key not in self._fields:
            raise AssertionError(
                f"engine read {key!r}, which this response does not contain "
                f"(schema has: {', '.join(sorted(self._fields))})"
            )
        return super().get(key, default)


# tenancy ActivityLogOut — note: no actor_role, no ip_address
_ACTIVITY = frozenset({"id", "actor_email", "action", "target_type", "target_id",
                       "detail", "created_at"})
# tenancy SchoolOut
_SCHOOL = frozenset({"id", "name", "slug", "status", "plan", "modules"})
# erp StaffOut — note: no department; that column belongs to SchoolClass
_STAFF = frozenset({"id", "school_id", "employee_no", "first_name", "last_name",
                    "email", "phone", "designation", "status", "user_id", "profile"})
# comm AnnouncementOut
_ANN = frozenset({"id", "author_id", "title", "body", "audience_type", "audience_value",
                  "is_pinned", "starts_on", "ends_on", "created_at"})
# lms CourseOut / ExamOut / ExamResultOut
_COURSE = frozenset({"id", "title", "description", "subject_id", "section_id",
                     "teacher_id", "academic_year_id", "status"})
_EXAM = frozenset({"id", "course_id", "subject_id", "title", "exam_type", "exam_date", "max_marks"})
_RESULT = frozenset({"id", "exam_id", "student_id", "marks_obtained", "grade_letter", "remarks"})

SCHOOLS = [
    Row(_SCHOOL, {"id": f"s{i}", "name": f"School {i}", "slug": f"school-{i}",
                  "plan": ["basic", "premium", "enterprise"][i % 3],
                  "status": "active" if i % 4 else "suspended"})
    for i in range(12)
]
EVENTS = [
    Row(_ACTIVITY, {"id": f"a{i}", "action": action, "actor_email": f"{who}@x.com",
                    "target_type": "school", "target_id": f"s{i}", "detail": {},
                    "created_at": f"2026-0{1 + i % 8}-15T10:00:00"})
    for i, (action, who) in enumerate([
        ("school.created", "root"), ("membership.role_changed", "root"),
        ("school.suspended", "head"), ("permission.granted", "root"),
        ("student.updated", "head"), ("membership.revoked", "head"),
    ])
]
COURSES = [Row(_COURSE, {"id": f"c{i}", "title": f"Course {i}", "subject_id": f"sub{i % 3}",
                         "teacher_id": f"t{i % 2}", "section_id": f"sec{i % 2}", "status": "active"})
           for i in range(6)]
STAFF = [Row(_STAFF, {"id": f"st{i}", "school_id": "sch1", "employee_no": f"E{i:03d}",
                      "first_name": f"A{i}", "last_name": "B",
                      "designation": ["Teacher", "Clerk"][i % 2], "status": "active"})
         for i in range(9)]
ANNOUNCEMENTS = [Row(_ANN, {"id": f"an{i}", "author_id": "u1", "title": f"Notice {i}",
                            "body": "…", "audience_type": ["all", "parents", "staff"][i % 3],
                            "is_pinned": False, "created_at": "2026-05-01T09:00:00"})
                 for i in range(7)]
EXAMS = [Row(_EXAM, {"id": f"e{i}", "title": f"Exam {i}", "max_marks": 100,
                     "course_id": f"c{i}", "subject_id": f"sub{i}", "exam_type": "term"})
         for i in range(3)]
# Marks spanning every grade band, so a distribution has something to show.
RESULTS = [Row(_RESULT, {"id": f"r{i}", "exam_id": "e0", "student_id": f"stu{i}",
                         "marks_obtained": m, "grade_letter": None, "remarks": None})
           for i, m in enumerate((95, 82, 71, 64, 55, 47, 38, 20))]


async def _fake_get(client, url, token, params=None):
    if "/tenancy/schools" in url:
        return {"items": SCHOOLS, "total": len(SCHOOLS)}
    if "/tenancy/stats" in url:
        return {"schools": 12, "active_schools": 9, "members": 400}
    if "/tenancy/activity" in url or "/rbac/audit" in url:
        return {"items": EVENTS, "total": len(EVENTS)}
    if "/payments/summary" in url:
        return {"total_billed": "100000", "total_collected": "72000", "outstanding": "28000",
                "invoices": 40, "paid_count": 30, "pending_count": 10}
    if "/results" in url:
        return {"items": RESULTS, "total": len(RESULTS)}
    if "/lms/exams" in url:
        return {"items": EXAMS, "total": len(EXAMS)}
    if "assignments" in url:
        return {"items": [], "total": 5}
    if "/lms/courses" in url:
        return {"items": COURSES, "total": len(COURSES)}
    if "/erp/staff" in url:
        return {"items": STAFF, "total": len(STAFF)}
    if "/erp/students" in url:
        return {"items": [], "total": 300}
    if "/comm/announcements" in url:
        return {"items": ANNOUNCEMENTS, "total": len(ANNOUNCEMENTS)}
    if "unread-count" in url:
        return {"count": 17}
    return {"items": [], "total": 0}


async def _fake_count(client, base, path, token):
    return int((await _fake_get(client, f"{base}{path}", token) or {}).get("total", 0))


class _Settings:
    tenancy_service_url = erp_service_url = lms_service_url = "http://x"
    payment_service_url = comm_service_url = ai_service_url = "http://x"


@pytest.fixture(autouse=True)
def _stub_services(monkeypatch):
    for mod in (engine, aggregator):
        monkeypatch.setattr(mod, "_get", _fake_get)
        monkeypatch.setattr(mod, "_count", _fake_count)
        # build_platform and the activity walk read strictly (a source that does
        # not answer is named, never zero), so the strict forms are stubbed too.
        monkeypatch.setattr(mod, "_get_strict", _fake_get)
    monkeypatch.setattr(aggregator, "_count_strict", _fake_count)


async def _run(report_key: str, filters: dict | None = None) -> dict:
    report = get_report(report_key)
    assert report is not None, report_key
    return await engine.generate(
        None, _Settings(), report=report, token="t",
        school_id=None if report.scope == "platform" else "sch1",
        filters=filters or {}, generated_by="superadmin",
    )


def _body(result: dict) -> str:
    return json.dumps({k: result[k] for k in ("summary", "charts", "columns", "rows")},
                      sort_keys=True, default=str)


# ---- every report runs, and no live report duplicates a sibling -----------

async def test_every_catalogued_report_generates():
    for report in REPORTS:
        result = await _run(report.key)
        assert result["reportKey"] == report.key
        assert {"summary", "charts", "columns", "rows", "live"} <= set(result)


async def test_no_live_report_is_identical_to_a_sibling():
    """The central invariant: two reports may share a body only while both are
    flagged representative — never while claiming to be live data."""
    for category in CATEGORIES:
        keys = [r.key for r in REPORTS if r.category == category.key]
        if len(keys) < 2:
            continue
        results = {k: await _run(k) for k in keys}
        bodies: dict[str, str] = {}
        for key, result in results.items():
            body = _body(result)
            clash = bodies.get(body)
            if clash is not None:
                assert not (result["live"] or results[clash]["live"]), (
                    f"{key} and {clash} return an identical body while claiming live data"
                )
            bodies.setdefault(body, key)


@pytest.mark.parametrize("category", ["platform_overview", "security_audit", "staff_hr",
                                      "homework", "communication", "academic"])
async def test_previously_collapsed_categories_are_fully_distinct(category):
    keys = [r.key for r in REPORTS if r.category == category]
    bodies = {_body(await _run(k)) for k in keys}
    assert len(bodies) == len(keys)


# ---- nothing invented is presented as live -------------------------------

# Nothing the platform genuinely does not store: no service has the field.
# (Sign-ins are recorded: the auth service writes them to the activity log, and
# the three sign-in reports read them — test_sa_reports_activity.py.)
NOT_RECORDED = [
    "security.superadmin_actions", "security.principal_actions",
    "module.feature_usage", "module.ai_tutor", "module.low_usage",
]
# Stored by a service, but not joined by this engine yet. Saying "not recorded"
# here would be its own false claim — PayrollRun rows and Submission rows exist.
NOT_AGGREGATED = [
    # Homework reads the ERP's tasks and submission counts now (homework_reports.py).
    # Staff attendance and payroll read the ERP now (attendance_reports.py, _staff_payroll).
    "staff.leave", "staff.workload",
    # Notification Delivery, Failed Notifications and Parent Engagement read the send log now (comm_reports.py).
    # Class / Subject / Student Performance read the formal exams now
    # (test_academic_breakdowns.py).
    "academic.teacher_subject_result",
]


def _check_placeholder(result: dict, expected_note: str) -> None:
    assert result["live"] is False
    # "—" with a note, never a 0 that would read as "none happened".
    assert all(c["value"] == "—" and c["note"] == expected_note for c in result["summary"])
    note = result["rows"][0]["note"]
    assert len(note) > 40 and "See" in note


@pytest.mark.parametrize("key", NOT_RECORDED)
async def test_unrecorded_subjects_say_not_recorded(key):
    _check_placeholder(await _run(key), "not recorded")


@pytest.mark.parametrize("key", NOT_AGGREGATED)
async def test_unjoined_data_is_not_called_unrecorded(key):
    """The platform does store these — the report just does not read them yet,
    and must not tell the user their data does not exist."""
    result = await _run(key)
    _check_placeholder(result, "not in this report yet")
    assert "not recorded" not in result["rows"][0]["note"]


async def test_the_two_placeholder_kinds_do_not_overlap():
    assert not set(NOT_RECORDED) & set(NOT_AGGREGATED)


async def test_actions_cannot_be_split_by_role_because_no_role_is_logged():
    """ActivityLogOut carries actor_email and no role. These two reports used to
    filter on `actor_role`, matching nothing while still claiming to be live."""
    for key in ("security.superadmin_actions", "security.principal_actions"):
        result = await _run(key)
        assert result["live"] is False
        assert "role" in result["rows"][0]["note"].lower()


async def test_audit_table_shows_only_columns_the_activity_log_has():
    result = await _run("security.audit_trail") if get_report("security.audit_trail") \
        else await _run("security.permission_change")
    headers = {c["header"] for c in result["columns"]}
    assert "Actor Role" not in headers and "IP" not in headers
    assert "Actor" in headers


async def test_staff_is_grouped_by_designation_not_a_department_it_lacks():
    """`department` is a SchoolClass column; StaffOut has no such field, so the
    old chart put every member of staff in one bucket called "General"."""
    result = await _run("staff.department_wise")
    assert result["live"] is True
    assert "Designation" in result["charts"][0]["title"]
    assert {p["label"] for p in result["charts"][0]["points"]} == {"Teacher", "Clerk"}
    # Department is read from the staff profile, where the staff form keeps it,
    # never invented: "—" when none is recorded.
    assert all(r["department"] for r in result["rows"])


async def test_grade_distribution_is_computed_from_marks_not_hardcoded():
    """It used to return the constant 22/34/26/12/6 whatever the results were."""
    result = await _run("academic.grade_distribution")
    counts = {r["grade"]: r["count"] for r in result["rows"]}
    assert sum(counts.values()) == len(RESULTS) * len(EXAMS)
    # RESULTS has one mark in each band per exam: 95=A, 82=A, 71=B, 64=B, 55=C, 47=C, 38=D, 20=F
    assert counts["A"] == 2 * len(EXAMS) and counts["F"] == 1 * len(EXAMS)
    assert result["live"] is True


async def test_pass_percentage_comes_from_marks_and_states_its_threshold():
    result = await _run("academic.grade_distribution")
    card = next(c for c in result["summary"] if c["label"] == "Pass Percentage")
    # 7 of 8 marks are at or above the 33% pass mark.
    assert card["value"] == f"{round(100 * 7 / 8, 1)}%"
    assert "33" in (card["note"] or "")


async def test_growth_does_not_claim_to_be_live():
    """No history is stored; the series is a spread of today's count."""
    assert (await _run("platform.growth"))["live"] is False


# ---- filters ---------------------------------------------------------------

@pytest.mark.parametrize("key,filters", [
    ("platform.total_schools", {"plan": "premium"}),
    ("platform.total_schools", {"status": "suspended"}),
    ("platform.total_schools", {"school_id": "school-3"}),
    ("tenants.list", {"plan": "basic"}),
    ("security.permission_change", {"date_to": "2026-02-01"}),
    ("user.activity", {"date_from": "2026-04-01"}),
    ("staff.department_wise", {"designation": "Teacher"}),
    # Message Activity reads conversations now, which have no audience.
    ("comm.announcement_delivery", {"audience": "parents"}),
])
async def test_an_advertised_filter_changes_the_result(key, filters):
    assert _body(await _run(key)) != _body(await _run(key, filters))
    for name in filters:
        assert name in honored_filters(get_report(key))


async def test_a_tenant_filter_narrows_the_count_not_just_the_table():
    """The aggregate stops describing the selection once it is filtered."""
    premium = await _run("platform.total_schools", {"plan": "premium"})
    total = next(c for c in premium["summary"] if c["label"] == "Total Schools")
    assert total["value"] == len([s for s in SCHOOLS if s["plan"] == "premium"])


async def test_only_honored_filters_are_advertised():
    for report in REPORTS:
        # A report listed with () has no filters, not its category's (BUG-235).
        allowed = set(HONORED_BY_REPORT[report.key] if report.key in HONORED_BY_REPORT
                      else HONORED_FILTERS.get(report.category, ()))
        assert set(honored_filters(report)) <= allowed
        # and the order the report declared them in is kept
        assert honored_filters(report) == [f for f in report.filters if f in allowed]


async def test_catalog_offers_no_filter_a_handler_would_ignore():
    for scope in (True, False):
        catalog = catalog_for(is_superadmin=True, has_school=scope)
        for cat in catalog["categories"]:
            for report in cat["reports"]:
                allowed = set(HONORED_BY_REPORT.get(report["key"]) or HONORED_FILTERS.get(cat["key"], ()))
                assert set(report["filters"]) <= allowed


async def test_a_blank_filter_value_is_ignored():
    base = _body(await _run("platform.total_schools"))
    assert _body(await _run("platform.total_schools", {"plan": "  "})) == base
