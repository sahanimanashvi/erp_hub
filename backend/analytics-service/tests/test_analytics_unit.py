"""Unit tests: bearer extraction + aggregation math (no live services needed)."""

from __future__ import annotations

import asyncio

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import httpx  # noqa: E402
import pytest  # noqa: E402
from app import aggregator, earlywarning  # noqa: E402
from app.deps import bearer_token  # noqa: E402
from app.schemas import Overview  # noqa: E402
from app.settings import get_settings  # noqa: E402
from skolar_common.exceptions import UnauthorizedError  # noqa: E402
from starlette.requests import Request  # noqa: E402


def _request(headers: dict) -> Request:
    raw = [(k.lower().encode(), v.encode()) for k, v in headers.items()]
    return Request({"type": "http", "headers": raw})


def test_bearer_token_from_header():
    assert bearer_token(_request({"authorization": "Bearer abc.def"})) == "abc.def"


def test_bearer_token_missing_raises():
    with pytest.raises(UnauthorizedError):
        bearer_token(_request({}))


@pytest.mark.asyncio
async def test_overview_aggregates_and_degrades_gracefully():
    # A transport that answers each endpoint deterministically; unknown paths 404.
    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p.endswith("/students"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 42}})
        if p.endswith("/staff"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 7}})
        if p.endswith("/classes"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 5}})
        if p.endswith("/courses"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 9}})
        if p.endswith("/exams"):
            return httpx.Response(200, json={"items": [
                {"id": "e1", "title": "Unit 1", "max_marks": 50},
            ], "meta": {"total": 1}})
        if p.endswith("/results"):
            return httpx.Response(200, json={"items": [
                {"marks_obtained": "40"}, {"marks_obtained": "30"},
            ], "meta": {"total": 2}})
        if p.endswith("/summary"):
            return httpx.Response(200, json={
                "total_billed": "5000", "total_collected": "5000",
                "outstanding": "0", "paid_count": 1, "pending_count": 0,
            })
        if p.endswith("/announcements"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 3}})
        return httpx.Response(404)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    data = await aggregator.build_overview(client, get_settings(), "tok")
    await client.aclose()

    ov = Overview.model_validate(data)
    assert ov.students == 42
    assert ov.staff == 7
    assert ov.courses == 9
    assert ov.announcements == 3
    assert ov.exam_avg_pct == 70.0            # (40/50 + 30/50)/2 = 70%
    assert ov.fees.total_collected == "5000"


def _core_handler(fail: set[str]):
    """Every endpoint answers, except those in `fail`, which time out."""
    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if any(p.endswith(f) for f in fail):
            raise httpx.ReadTimeout("pool busy", request=request)
        if p.endswith("/summary"):
            return httpx.Response(200, json={"total_billed": "10", "total_collected": "5",
                                             "outstanding": "5", "paid_count": 1, "pending_count": 1})
        if p.endswith("/exams"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 0}})
        return httpx.Response(200, json={"items": [], "meta": {"total": 391}})
    return handler


@pytest.mark.asyncio
async def test_overview_never_reports_an_unreachable_service_as_zero(monkeypatch):
    # The bug: /students timed out under load and the principal saw "0 Students".
    monkeypatch.setattr(aggregator.asyncio, "sleep", _no_sleep)
    client = httpx.AsyncClient(transport=httpx.MockTransport(_core_handler({"/students"})))
    with pytest.raises(aggregator.DownstreamUnavailable) as e:
        await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert e.value.status_code == 503


@pytest.mark.asyncio
async def test_a_refusal_still_degrades_to_empty():
    # 403 is an answer, not an outage: a role without fee access keeps its dashboard.
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/summary"):
            return httpx.Response(403)
        return _core_handler(set())(request)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    data = await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert data["students"] == 391 and data["fees"]["total_collected"] == "0"


@pytest.mark.asyncio
async def test_a_transient_failure_is_retried_once(monkeypatch):
    monkeypatch.setattr(aggregator.asyncio, "sleep", _no_sleep)
    calls = {"n": 0}
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/students"):
            calls["n"] += 1
            if calls["n"] == 1:
                raise httpx.ConnectError("reset", request=request)
        return _core_handler(set())(request)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    data = await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert data["students"] == 391 and calls["n"] == 2


@pytest.mark.asyncio
async def test_overview_and_academic_share_one_exam_fanout():
    hits = {"exams": 0}
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/exams"):
            hits["exams"] += 1
        return _core_handler(set())(request)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await asyncio.gather(
        aggregator.build_overview(client, get_settings(), "tok"),
        aggregator.build_academic(client, get_settings(), "tok"),
    )
    await client.aclose()
    assert hits["exams"] == 1


async def _no_sleep(_):
    return None


def test_cache_audience_is_school_and_role_not_the_token():
    import base64, json
    def tok(claims):
        return "h." + base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=") + ".s"
    a = aggregator._audience(tok({"sch": "s1", "role": "principal", "jti": "1"}))
    b = aggregator._audience(tok({"sch": "s1", "role": "principal", "jti": "2"}))
    assert a == b == "s1:principal"                       # a refreshed token still hits
    assert aggregator._audience(tok({"sch": "s2", "role": "principal"})) != a
    assert aggregator._audience(tok({"sch": "s1", "role": "teacher"})) != a
    assert aggregator._audience("tok") == "tok"           # unparseable → private entry


@pytest.mark.asyncio
async def test_an_absent_student_does_not_500_the_dashboard():
    """An absentee's result has marks_obtained = null. float(None) used to raise
    out of the averaging and 500 /overview and /academic for the whole school —
    the principal dashboard's "Couldn't load dashboard data" banner. Absent rows
    are left out of the average, not counted as zero."""
    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p.endswith(("/students", "/staff", "/classes", "/courses", "/announcements")):
            return httpx.Response(200, json={"items": [], "meta": {"total": 1}})
        if p.endswith("/exams"):
            return httpx.Response(200, json={"items": [
                {"id": "e1", "title": "Unit 1", "max_marks": 50},
            ], "meta": {"total": 1}})
        if p.endswith("/results"):
            return httpx.Response(200, json={"items": [
                {"marks_obtained": "40"},
                {"marks_obtained": None, "is_absent": True},
            ], "meta": {"total": 2}})
        if p.endswith("/summary"):
            return httpx.Response(200, json={})
        return httpx.Response(404)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    ov = await aggregator.build_overview(client, get_settings(), "tok-absent", strict=True)
    ac = await aggregator.build_academic(client, get_settings(), "tok-absent", strict=True)
    await client.aclose()

    assert ov["exam_avg_pct"] == 80.0          # 40/50, the absentee left out
    assert ac["exam_performance"][0]["results"] == 1


def _school_with_a_stray_class(year_id: str = "y-2026"):
    """QA Test School as RPT-006 found it: Class 5 and Class 6 in the current
    session, plus a Class 7 somebody added without picking one.

    /classes answers 3 unfiltered and 2 for the current session, which is what
    the real endpoint does — `academic_year_id` is an equality filter, so a row
    with no session matches no session.
    """
    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p.endswith("/academic-years"):
            return httpx.Response(200, json={"items": [
                {"id": "y-2025", "name": "2025-2026", "is_current": False},
                {"id": year_id, "name": "2026-2027", "is_current": True},
            ], "meta": {"total": 2}})
        if p.endswith("/classes"):
            scoped = request.url.params.get("academic_year_id")
            return httpx.Response(200, json={"items": [], "meta": {
                "total": 2 if scoped == year_id else 3,
            }})
        if p.endswith("/summary"):
            return httpx.Response(200, json={"total_billed": "0", "total_collected": "0",
                                             "outstanding": "0", "paid_count": 0, "pending_count": 0})
        if p.endswith("/exams"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 0}})
        return httpx.Response(200, json={"items": [], "meta": {"total": 3}})
    return handler


@pytest.mark.asyncio
async def test_rpt_006_classes_tile_counts_only_the_current_session():
    # The bug: the tile read 3 because it counted Class 7, which has no session
    # and so no section, timetable or enrolment. "Configured" is this session's.
    client = httpx.AsyncClient(transport=httpx.MockTransport(_school_with_a_stray_class()))
    data = await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert data["classes"] == 2


@pytest.mark.asyncio
async def test_a_school_with_no_current_session_still_counts_every_class():
    # Nothing marked current: narrowing to a session it has not named would
    # report 0 classes to a school that has three.
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/academic-years"):
            return httpx.Response(200, json={"items": [
                {"id": "y-2025", "name": "2025-2026", "is_current": False},
            ], "meta": {"total": 1}})
        return _school_with_a_stray_class()(request)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    data = await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert data["classes"] == 3


@pytest.mark.asyncio
async def test_classes_predating_the_per_session_model_are_not_counted_as_zero():
    # A school whose classes all carry no session: the current one holds none,
    # and a tile reading 0 would be worse than the over-count this fixes.
    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.path
        if p.endswith("/classes") and request.url.params.get("academic_year_id"):
            return httpx.Response(200, json={"items": [], "meta": {"total": 0}})
        return _school_with_a_stray_class()(request)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    data = await aggregator.build_overview(client, get_settings(), "tok", strict=True)
    await client.aclose()
    assert data["classes"] == 3


# ── RPT-018: the At-Risk panel names the students it flags ──────────────────
#
# The dashboard listed raw uuids where the names belong ("34a14d94-a2d8-…"),
# while the Early Warning page — which fans out over the roster — showed real
# names. The cached list is folded from bus events, and no event carries a
# name, so `student_profiles.name` was never anything but NULL.


def _roster_handler(pages: list[list[dict]]):
    """/api/erp/students answered a page at a time; everything else 404s.

    Counts the calls, because the point of the fix is that the roster is read
    once and the answer kept, not read again for every dashboard refresh.
    """
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if not request.url.path.endswith("/students"):
            return httpx.Response(404)
        offset = int(request.url.params.get("offset", 0))
        calls.append(offset)
        page = pages[offset // 100] if offset // 100 < len(pages) else []
        return httpx.Response(200, json={"items": page, "meta": {"total": sum(len(p) for p in pages)}})

    return handler, calls


@pytest.mark.asyncio
async def test_rpt_018_at_risk_rows_carry_student_names(monkeypatch):
    saved: dict = {}
    monkeypatch.setattr(
        earlywarning, "store_save_names",
        lambda names, **kw: saved.update(names) or len(names),
    )
    handler, calls = _roster_handler([[
        {"id": "s-1", "first_name": "QA", "last_name": "Student Two"},
        {"id": "s-2", "first_name": "QA", "last_name": "Student One"},
        {"id": "s-3", "first_name": "QA", "last_name": "Student Three"},
    ]])
    at_risk = [
        {"student_id": "s-1", "name": None, "risk": "high"},
        {"student_id": "s-2", "name": "", "risk": "watch"},
    ]
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await earlywarning.fill_missing_names(
        client, get_settings(), "tok", at_risk, school_id="school-1",
    )
    await client.aclose()

    assert [a["name"] for a in at_risk] == ["QA Student Two", "QA Student One"]
    # Written back to the store, so the next request needs no roster read.
    assert saved == {"s-1": "QA Student Two", "s-2": "QA Student One"}
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_rpt_018_a_row_that_already_has_a_name_costs_no_roster_read(monkeypatch):
    monkeypatch.setattr(earlywarning, "store_save_names", lambda names, **kw: len(names))
    handler, calls = _roster_handler([[{"id": "s-1", "first_name": "QA", "last_name": "Student Two"}]])
    at_risk = [{"student_id": "s-1", "name": "QA Student Two", "risk": "high"}]
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await earlywarning.fill_missing_names(client, get_settings(), "tok", at_risk)
    await client.aclose()

    assert calls == []
    assert at_risk[0]["name"] == "QA Student Two"


@pytest.mark.asyncio
async def test_rpt_018_a_name_on_the_second_roster_page_is_still_found(monkeypatch):
    monkeypatch.setattr(earlywarning, "store_save_names", lambda names, **kw: len(names))
    first = [{"id": f"other-{i}", "first_name": "Other", "last_name": str(i)} for i in range(100)]
    second = [{"id": "s-9", "first_name": "QA", "last_name": "Student Nine"}]
    handler, calls = _roster_handler([first, second])
    at_risk = [{"student_id": "s-9", "name": None, "risk": "watch"}]
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await earlywarning.fill_missing_names(client, get_settings(), "tok", at_risk)
    await client.aclose()

    assert at_risk[0]["name"] == "QA Student Nine"
    assert calls == [0, 100]


@pytest.mark.asyncio
async def test_rpt_018_an_unreadable_roster_leaves_the_panel_standing(monkeypatch):
    monkeypatch.setattr(earlywarning.asyncio, "sleep", _no_sleep)
    monkeypatch.setattr(earlywarning, "store_save_names", lambda names, **kw: len(names))

    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("pool busy", request=request)

    at_risk = [{"student_id": "s-1", "name": None, "risk": "high"}]
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await earlywarning.fill_missing_names(client, get_settings(), "tok", at_risk)
    await client.aclose()

    # No name to be had, but the row — and the count it feeds — survives.
    assert at_risk[0]["name"] is None
    assert at_risk[0]["risk"] == "high"


def test_rpt_018_a_student_with_no_name_falls_back_to_the_admission_number():
    assert earlywarning.student_name({"first_name": "QA", "last_name": "Stu"}) == "QA Stu"
    assert earlywarning.student_name({"admission_no": "ADM-2026-0009"}) == "ADM-2026-0009"
    assert earlywarning.student_name({}) == ""
