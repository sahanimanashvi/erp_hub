"""Principal Reports, re-tested and failed (bug sheet round 2), the server half.

BUG-179, BUG-200  one audit entry per real action, also for three requests at once
BUG-185           a schedule can be Excel or PDF too, and the scheduler makes a real PDF
BUG-208           Student Performance reads marks on an exam whose status was never updated
BUG-234           Staff: one employee-number form, the department the record has,
                  and a category's own audit log ("staff_hr" holds "staff.*")
BUG-235           Staff: department / designation / status filters, staff attendance too
BUG-238           a saved report can be edited
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from app import aggregator  # noqa: E402
from app.api.routes import reports as routes  # noqa: E402
from app.reports import academic_breakdowns as ab  # noqa: E402
from app.reports import attendance_reports, catalog, engine, pdf, runner, staff_roster  # noqa: E402
from app.schemas_reports import GenerateRequest, ScheduleCreate, ScheduleUpdate, TemplateUpdate  # noqa: E402
from app.settings import get_settings  # noqa: E402
from tests.test_reports_engine import _fake_count, _fake_get  # noqa: E402
from tests.test_reports_runner import NOW, FakeSession, _schedule  # noqa: E402


# ---- BUG-185: Excel and PDF schedules, and a real PDF ----------------------

def test_bug185_a_schedule_takes_pdf_and_excel() -> None:
    for fmt in ("csv", "excel", "pdf"):
        assert ScheduleCreate(report_key="overview.dashboard", name="Weekly", recipients=["a@school.in"], export_format=fmt).export_format == fmt
    assert ScheduleUpdate(export_format="pdf").export_format == "pdf"
    with pytest.raises(ValidationError):
        ScheduleCreate(report_key="overview.dashboard", name="Weekly", recipients=["a@school.in"], export_format="docx")


def test_bug185_the_pdf_is_a_pdf_of_the_report() -> None:
    report = {
        "title": "Department-wise Staff", "categoryLabel": "Staff / HR Reports", "generatedAt": "2026-11-23T04:30:00+00:00",
        "filtersApplied": {"designation": "Teacher"},
        "summary": [{"label": "Total Staff", "value": 3}, {"label": "Fees", "value": "₹1,000", "note": None}],
        "columns": [{"key": "name", "header": "Name"}, {"key": "amt", "header": "Amount", "align": "right"}],
        "rows": [{"name": f"Teacher (#{i})", "amt": i * 1.5} for i in range(150)],
    }
    out = pdf.from_report(report, school_name="Demo School")
    assert out.startswith(b"%PDF-1.4") and out.rstrip().endswith(b"%%EOF")
    assert b"Department-wise Staff" in out and b"Rs.1,000" in out and b"Teacher \\(#1\\)" in out
    assert b"23 Nov 2026, 10:00" in out  # the school's clock
    assert out.count(b"/Type /Page ") >= 2  # 150 rows go over a sheet, header repeated
    # the xref points at each object
    xref = int(out.rsplit(b"startxref\n", 1)[1].split(b"\n")[0])
    assert out[xref:xref + 4] == b"xref"


async def test_bug185_the_scheduler_mails_a_pdf(monkeypatch) -> None:
    for mod in (engine, aggregator):
        monkeypatch.setattr(mod, "_get", _fake_get)
        monkeypatch.setattr(mod, "_count", _fake_count)
        # build_platform and the activity walk read strictly (a source that does
        # not answer is named, never zero), so the strict forms are stubbed too.
        monkeypatch.setattr(mod, "_get_strict", _fake_get)
    monkeypatch.setattr(aggregator, "_count_strict", _fake_count)
    got: list = []

    async def fake(cfg, *, to, subject, body, attachments=()):
        got.extend(attachments)
        return True

    monkeypatch.setattr(runner, "send_email", fake)
    row = _schedule()
    row.export_format = "pdf"
    assert await runner.run_one(None, get_settings(), FakeSession([]), row, now=NOW) == "ok"
    att = got[0]
    assert att.mime_type == "application/pdf" and att.filename.endswith(".pdf")
    assert isinstance(att.content, bytes) and att.content.startswith(b"%PDF")


# ---- BUG-179, BUG-200: one entry per real action ---------------------------

class _Audit:
    rows: list[dict] = []

    def __init__(self, _db):
        pass

    async def recent(self, **_kw):
        return []  # nothing committed yet: three requests at once see none of each other

    async def record(self, **kw):
        _Audit.rows.append(kw)

    async def list(self, **kw):
        _Audit.listed = kw
        return []


@pytest.fixture
def audit(monkeypatch):
    _Audit.rows = []
    routes._CLAIMS.clear()
    monkeypatch.setattr(routes, "AuditRepository", _Audit)
    return _Audit


def _principal():
    return SimpleNamespace(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), is_superadmin=False,
                           role=SimpleNamespace(value="principal"), role_key="principal")


_REQ = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))


async def test_bug200_three_clicks_at_once_are_one_run_and_one_entry(monkeypatch, audit) -> None:
    runs = 0

    async def gen(*_a, **_k):
        nonlocal runs
        runs += 1
        await asyncio.sleep(0.05)
        return {"reportKey": "academic.student_performance", "rows": []}

    monkeypatch.setattr(routes.engine, "generate", gen)
    who = _principal()
    body = GenerateRequest(reportKey="academic.student_performance", filters={"class_id": "c3"})
    await asyncio.gather(*(routes.generate_report(body, _REQ, who, "tok", None) for _ in range(3)))
    assert runs == 1
    assert [r["action"] for r in audit.rows] == ["report.generated"]


async def test_bug179_opening_a_page_is_not_an_entry(monkeypatch, audit) -> None:
    async def gen(*_a, **_k):
        return {"reportKey": "overview.dashboard"}

    monkeypatch.setattr(routes.engine, "generate", gen)
    who = _principal()
    for _ in range(8):
        await routes.generate_report(GenerateRequest(reportKey="overview.dashboard", auto=True), _REQ, who, "tok", None)
    assert audit.rows == []


async def test_bug179_a_print_twice_in_a_row_is_one_entry(audit) -> None:
    who = _principal()
    body = routes.PrintedRequest(reportKey="overview.dashboard", filters={})
    await routes.report_printed(body, _REQ, who, None)
    await routes.report_printed(body, _REQ, who, None)
    assert [r["action"] for r in audit.rows] == ["report.printed"]


# ---- BUG-234: a category's own log, schedules and staff fields -------------

def test_bug234_a_category_is_its_reports_by_the_catalog() -> None:
    staff = catalog.report_keys_in("staff_hr")
    assert staff and all(k.startswith("staff.") for k in staff)
    assert all(k.startswith("comm.") for k in catalog.report_keys_in("communication") or [])
    assert catalog.in_category("staff.department_wise", "staff_hr")
    assert not catalog.in_category("academic.class_performance", "staff_hr")


async def test_bug234_the_staff_pages_audit_log_reads_staff_reports(audit) -> None:
    await routes.list_audit(category="staff_hr", principal=_principal(), db=None)
    assert audit.listed["report_keys"] == catalog.report_keys_in("staff_hr")
    assert audit.listed["key_prefix"] is None


def test_bug234_employee_numbers_in_one_form_never_shared() -> None:
    staff = [{"id": "a", "employee_no": "EMP-2"}, {"id": "b", "employee_no": "001"}, {"id": "c", "employee_no": "T-17"},
             {"id": "d", "employee_no": "emp 14"}]
    assert staff_roster.employee_numbers(staff) == {"a": "EMP-002", "b": "EMP-001", "c": "T-17", "d": "EMP-014"}
    clash = [{"id": "a", "employee_no": "EMP-2"}, {"id": "b", "employee_no": "002"}]
    assert staff_roster.employee_numbers(clash) == {"a": "EMP-2", "b": "002"}


def test_bug234_department_is_the_one_on_the_staff_record() -> None:
    assert staff_roster.department({"profile": {"department": " Science  Dept "}}) == "Science Dept"
    assert staff_roster.department({"profile": {"department": "9876543210"}}) == ""
    assert staff_roster.department({"profile": None}) == ""
    assert staff_roster.designation({"designation": "teacher", "profile": {"role": "PGT Maths"}}) == "PGT Maths"


STAFF = [
    {"id": "s1", "first_name": "Asha", "last_name": "Rao", "designation": "Teacher", "employee_no": "EMP-2", "status": "active",
     "profile": {"department": "Science"}},
    {"id": "s2", "first_name": "Ravi", "last_name": None, "designation": "Clerk", "employee_no": "001", "status": "active",
     "profile": {"department": "Administration"}},
    {"id": "s3", "first_name": "Meena", "last_name": "K", "designation": "Teacher", "employee_no": "003", "status": "inactive",
     "profile": {}},
]


@pytest.fixture
def staff_erp(monkeypatch):
    async def get(_c, url, _t, params=None):
        if url.endswith("/api/erp/staff"):
            return {"items": STAFF if not (params or {}).get("offset") else []}
        if url.endswith("/attendance/range"):
            return [{"person_id": "s1", "date": "2026-11-20", "status": "present"},
                    {"person_id": "s2", "date": "2026-11-20", "status": "absent"}]
        return {"items": []}

    monkeypatch.setattr(engine, "_get", get)
    monkeypatch.setattr(attendance_reports, "_get", get)


class _S:
    erp_service_url = "http://erp"


async def _staff_report(key: str, filters: dict | None = None) -> dict:
    return await engine._h_staff({"client": None, "settings": _S(), "token": "t", "report": catalog.get_report(key),
                                  "filters": filters or {}, "counts": {}})


async def test_bug234_department_wise_reads_department_and_one_number_form(staff_erp) -> None:
    out = await _staff_report("staff.department_wise")
    by = {r["name"]: r for r in out["rows"]}
    assert by["Asha Rao"]["department"] == "Science" and by["Ravi"]["department"] == "Administration"
    assert by["Meena K"]["department"] == "Not set"
    assert [by[n]["employee_no"] for n in ("Asha Rao", "Ravi", "Meena K")] == ["EMP-002", "EMP-001", "EMP-003"]
    assert next(c for c in out["summary"] if c["label"] == "Departments")["value"] == 2
    assert out["charts"][0]["title"] == "Staff by Department"


async def test_bug234_staff_attendance_shows_number_and_department(staff_erp) -> None:
    out = await _staff_report("staff.attendance", {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    headers = [c["header"] for c in out["columns"]]
    assert "Employee No" in headers and "Department" in headers and "Class / Section" not in headers
    asha = next(r for r in out["rows"] if r["name"] == "Asha Rao")
    assert asha["department"] == "Science"


# ---- BUG-235: real filters for the staff reports ---------------------------

def test_bug235_staff_filters_are_offered() -> None:
    cat = {c["key"]: c for c in catalog.catalog_for(is_superadmin=False, has_school=True)["categories"]}["staff_hr"]
    by = {r["key"]: r["filters"] for r in cat["reports"]}
    assert set(by["staff.department_wise"]) >= {"department", "designation", "status"}
    assert set(by["staff.attendance"]) >= {"date_from", "date_to", "department", "designation", "status"}
    assert by["staff.payroll"] == []  # nothing it would honour


async def test_bug235_filters_narrow_the_roster(staff_erp) -> None:
    assert {r["name"] for r in (await _staff_report("staff.department_wise", {"department": "science"}))["rows"]} == {"Asha Rao"}
    assert {r["name"] for r in (await _staff_report("staff.department_wise", {"designation": "Teacher", "status": "inactive"}))["rows"]} == {"Meena K"}
    att = await _staff_report("staff.attendance", {"date_from": "2026-11-01", "date_to": "2026-11-30", "department": "Administration"})
    assert [r["name"] for r in att["rows"]] == ["Ravi"]


# ---- BUG-238: Edit for a saved report ---------------------------------------

def test_bug238_a_saved_report_can_be_edited() -> None:
    assert any(r.path == "/api/reports/templates/{template_id}" and "PUT" in r.methods for r in routes.router.routes)
    assert TemplateUpdate(name="  Weekly   staff ").name == "Weekly staff"
    with pytest.raises(ValidationError):
        TemplateUpdate(name="x")


# ---- BUG-208: Student Performance reads the marks ---------------------------

def test_bug208_marks_on_an_exam_still_marked_scheduled_are_read(monkeypatch) -> None:
    exams = [{"id": "e1", "name": "Unit Test 1", "class_id": "c3", "marks_status": "scheduled", "paper_count": 2},
             {"id": "e2", "name": "No papers", "class_id": "c3", "marks_status": "scheduled", "paper_count": 0}]
    results = {"e1": [
        {"student_id": "a", "student_name": "Akash kumar", "admission_no": "A1", "percentage": 70.6, "subjects": []},
        {"student_id": "b", "student_name": "Bina", "admission_no": "B1", "percentage": 28.2, "subjects": []},
    ]}
    asked: list[str] = []

    async def get(_c, url, _t, params=None):
        if url.endswith("/api/erp/exams"):
            return {"items": exams}
        if url.endswith("/api/erp/classes"):
            return {"items": [{"id": "c3", "name": "Class 3"}]}
        if url.endswith("/api/erp/sections"):
            return {"items": []}
        if "/results" in url:
            ex = url.split("/exams/")[1].split("/")[0]
            asked.append(ex)
            return results.get(ex, [])
        raise AssertionError(url)

    monkeypatch.setattr(ab, "_get", get)
    data = asyncio.run(ab.load(None, _S(), "t", {}))
    out = ab.student_performance(data, {})
    cards = {c["label"]: c["value"] for c in out["summary"]}
    assert cards == {"Students Graded": 2, "Top Score": "70.6% (Akash kumar)", "Student Average": "49.4%"}
    assert asked == ["e1"]  # an exam with no papers is not read

