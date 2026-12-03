"""Cross-domain aggregation over the other services' HTTP APIs.

Every call forwards the caller's bearer token, so each downstream service applies
its own RLS + permission checks — analytics never reaches into another service's
database.

A downstream that ANSWERS "no" (403, 404) degrades to empty: a role that may not
see fees still gets a dashboard. A downstream that does not answer at all —
timeout, connection error, 5xx — is a different thing and must never be reported
as a fact. It used to be: `_get` swallowed every exception, `_count` turned the
resulting None into 0, and a principal with 391 students was shown "0 Students,
0 Classes, ₹0 collected" with a 200 OK. That happened whenever the process was
briefly saturated, because every service here runs in ONE process on ONE shared
DB pool (8+8) and a dashboard load fans out to ~60 calls back into that same
process — the inner calls queue for a connection, the 10s timeout below fires,
and the zeros were served. Now the call is retried once, and if the core facts
still cannot be had the endpoint says so (503) and the portal shows its
"couldn't load" banner and retries, instead of inventing an empty school.
"""

from __future__ import annotations

import asyncio
import time
import weakref

import httpx
from fastapi import status
from skolar_common.exceptions import AppError

from app.settings import AnalyticsSettings


class DownstreamUnavailable(AppError):
    """A service we aggregate from did not answer. Never render this as zero."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "upstream_unavailable"


# The fan-out lands on this same process and this same DB pool. Unbounded, one
# dashboard opened 50+ simultaneous requests against 16 connections; six at a
# time finishes just as fast and leaves the pool for everyone else.
_MAX_CONCURRENT = 6
_TIMEOUT = 10.0
_sems: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = weakref.WeakKeyDictionary()


def _downstream() -> asyncio.Semaphore:
    # Per event loop: a semaphore binds to the loop that first waits on it.
    loop = asyncio.get_running_loop()
    sem = _sems.get(loop)
    if sem is None:
        sem = _sems[loop] = asyncio.Semaphore(_MAX_CONCURRENT)
    return sem


async def _get_strict(client: httpx.AsyncClient, url: str, token: str, params: dict | None = None):
    """JSON on 200, None when the service answered but refused, raises
    DownstreamUnavailable when it did not answer (after one retry)."""
    last: Exception | str = "no response"
    for attempt in (1, 2):
        try:
            async with _downstream():
                r = await client.get(
                    url, headers={"authorization": f"Bearer {token}"}, params=params, timeout=_TIMEOUT
                )
            if r.status_code == 200:
                return r.json()
            if r.status_code < 500:
                return None  # answered: not permitted / not found → legitimately empty
            last = f"HTTP {r.status_code}"
        except (httpx.HTTPError, asyncio.TimeoutError) as e:
            last = e
        if attempt == 1:
            await asyncio.sleep(0.3)
    raise DownstreamUnavailable(
        "A service the dashboard reads from did not respond. Please retry.",
        details={"url": url.split("?")[0], "cause": type(last).__name__ if isinstance(last, Exception) else last},
    )


async def _get(client: httpx.AsyncClient, url: str, token: str, params: dict | None = None):
    """The lenient form, and the contract student360, earlywarning and the
    reports engine import: an unreachable service degrades to None. Right for
    secondary figures; WRONG for a headline count — use `_get_strict` there."""
    try:
        return await _get_strict(client, url, token, params)
    except Exception:  # noqa: BLE001 — a downstream hiccup shouldn't break a secondary figure
        return None


async def _count(client: httpx.AsyncClient, base: str, path: str, token: str) -> int:
    data = await _get(client, f"{base}{path}", token, {"limit": 1})
    return int((data or {}).get("meta", {}).get("total", 0))


async def _count_strict(client: httpx.AsyncClient, base: str, path: str, token: str) -> int:
    """`_count` for a headline figure: raises rather than answering 0."""
    data = await _get_strict(client, f"{base}{path}", token, {"limit": 1})
    return int((data or {}).get("meta", {}).get("total", 0))


# /overview and /academic are requested together by every dashboard and both
# need this — the single most expensive thing here (one call per exam). Share
# the in-flight computation and keep the answer, per client and token, so the
# pair costs one fan-out instead of two.
#
# Two minutes, not twenty seconds: this fan-out is ~1.1s of a ~1.4s dashboard
# load, and an exam AVERAGE moves only when a teacher saves marks — a principal
# flipping between pages was paying for it on every visit. Only this is held;
# student/staff/class counts and fees are read live on every request.
_PERF_TTL = 120.0
_perf_cache: "weakref.WeakKeyDictionary[httpx.AsyncClient, dict]" = weakref.WeakKeyDictionary()


def _audience(token: str) -> str:
    """Who a cached answer may be shared with: everyone holding the same role in
    the same school, since that is exactly what decides what downstream returns.

    Keyed on the raw token the cache missed on every sign-in and every 15-minute
    refresh. The claims are read WITHOUT verifying the signature, which is safe
    here and only here: the routes that reach this have already verified the
    token (require_school), and an unparseable one falls back to the token
    itself — a private entry, never a shared one.
    """
    import base64
    import json

    try:
        payload = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        school, role = claims.get("sch"), claims.get("role")
        if school and role:
            return f"{school}:{role}"
    except Exception:  # noqa: BLE001
        pass
    return token


async def _exam_performance(
    client: httpx.AsyncClient, lms: str, token: str, cap: int = 25, erp: str | None = None
) -> tuple[list[dict], float]:
    try:
        slot = _perf_cache.setdefault(client, {})
    except TypeError:  # a stand-in client that cannot be weakly referenced (tests)
        return await _exam_performance_uncached(client, lms, token, cap, erp)
    key = (lms, _audience(token), cap, erp)
    hit = slot.get(key)
    if hit and (time.monotonic() - hit[0] < _PERF_TTL or not hit[1].done()):
        return await asyncio.shield(hit[1])
    for k in [k for k, (ts, t) in slot.items() if t.done() and time.monotonic() - ts >= _PERF_TTL]:
        slot.pop(k, None)
    task = asyncio.ensure_future(_exam_performance_uncached(client, lms, token, cap, erp))
    slot[key] = (time.monotonic(), task)
    try:
        return await asyncio.shield(task)
    except BaseException:
        slot.pop(key, None)  # never cache a failure
        raise


async def _exam_performance_uncached(
    client: httpx.AsyncClient, lms: str, token: str, cap: int = 25, erp: str | None = None
) -> tuple[list[dict], float]:
    """Every assessment the school has marked, and the cohort average in each.

    Two stores hold them: the teacher gradebook in lms-service, and the formal
    exams a school marks through Result Management, which erp-service releases
    exam by exam. Only the gradebook was read here, so a school that marks
    through Result Management saw an Exam Avg that ignored the results it had
    just published. Both are counted now — the ERP side only once published,
    since an unreleased mark does not belong on a dashboard.
    """
    exams = (await _get(client, f"{lms}/api/lms/exams", token, {"limit": 100})) or {}
    items = exams.get("items", [])[:cap]

    async def one(ex: dict) -> dict:
        res = (await _get(client, f"{lms}/api/lms/exams/{ex['id']}/results", token, {"limit": 100})) or {}
        results = res.get("items", [])
        max_marks = float(ex.get("max_marks") or 100) or 100.0
        # An absent student's result carries marks_obtained = null. float(None)
        # raised TypeError here — not an httpx error, so nothing caught it — and
        # one absentee anywhere in the school 500'd /overview and /academic,
        # which is the principal dashboard's "Couldn't load dashboard data"
        # banner. Absent / unmarked rows are not a score of zero; they are left
        # out of the average, the same rule reports/engine.py already follows.
        pcts = []
        for r in results:
            try:
                pcts.append(100.0 * float(r["marks_obtained"]) / max_marks)
            except (KeyError, TypeError, ValueError):
                continue
        avg = round(sum(pcts) / len(pcts), 1) if pcts else 0.0
        return {"title": ex["title"], "avg_pct": avg, "results": len(pcts)}

    perf = list(await asyncio.gather(*[one(e) for e in items])) if items else []
    if erp:
        raw = (await _get(client, f"{erp}/api/erp/exams/performance", token)) or []
        # Every other service in this file answers with a paginated
        # {items, total}; iterating that walks its KEYS, so `f.get(...)` was
        # called on the string "items" and raised. Accept either shape.
        formal = raw.get("items", []) if isinstance(raw, dict) else raw
        perf += [
            {"title": f.get("title", "Exam"), "avg_pct": float(f.get("avg_pct") or 0),
             "results": int(f.get("results") or 0)}
            for f in formal
        ]
    graded = [p["avg_pct"] for p in perf if p["results"] > 0]
    overall = round(sum(graded) / len(graded), 1) if graded else 0.0
    return perf, overall


async def current_year_id(client, s: AnalyticsSettings, token: str) -> str | None:
    """The school's current session, or None when it has not named one.

    Lenient even on the strict path: this only narrows a count, so a session
    lookup that cannot be made should leave the count as it was rather than
    fail the whole dashboard.
    """
    data = await _get(
        client, f"{s.erp_service_url}/api/erp/academic-years", token, {"limit": 100}
    )
    for year in (data or {}).get("items", []):
        if year.get("is_current") and year.get("id"):
            return str(year["id"])
    return None


async def classes_count(client, s: AnalyticsSettings, token: str, *, strict: bool = False) -> int:
    """How many classes the school runs — this session's, not every session's.

    A class belongs to ONE session (see ``list_classes`` in erp-service: "a
    school in its second year has two of every name"), so counting every row
    means a school is shown its whole history as if it were today — twice the
    ladder in year two — and counts a class somebody added without picking a
    session, which no section, timetable or enrolment can reach. The dashboard
    tile is captioned "Configured", and what is configured is this session.
    """
    get = _get_strict if strict else _get
    url = f"{s.erp_service_url}/api/erp/classes"
    year = await current_year_id(client, s, token)
    params = {"limit": 1} if year is None else {"limit": 1, "academic_year_id": year}
    total = int(((await get(client, url, token, params)) or {}).get("meta", {}).get("total", 0))
    # A school whose classes predate the per-session model has none in the
    # current one. Falling back leaves its tile as it was rather than reading
    # 0: the point is to stop over-counting, never to start under-counting.
    if year is not None and total == 0:
        total = int(((await get(client, url, token, {"limit": 1})) or {}).get("meta", {}).get("total", 0))
    return total


async def enrollment_counts(client, s: AnalyticsSettings, token: str, *, strict: bool = False) -> dict:
    """`strict=True` is for the live dashboard, where an unreachable service must
    surface as an error rather than as "0 students". Reports keep the lenient
    default: a scheduled CSV with a gap beats no CSV."""
    count = _count_strict if strict else _count
    students, staff, classes, courses = await asyncio.gather(
        count(client, s.erp_service_url, "/api/erp/students", token),
        count(client, s.erp_service_url, "/api/erp/staff", token),
        classes_count(client, s, token, strict=strict),
        count(client, s.lms_service_url, "/api/lms/courses", token),
    )
    return {"students": students, "staff": staff, "classes": classes, "courses": courses}


async def build_overview(client, s: AnalyticsSettings, token: str, *, strict: bool = False) -> dict:
    """`strict=True` (the live dashboard route) refuses to report an unreachable
    service as zero — see the module docstring. Reports call it lenient."""
    fees_get = _get_strict if strict else _get
    counts, (_, exam_avg), fees, announcements = await asyncio.gather(
        enrollment_counts(client, s, token, strict=strict),
        _exam_performance(client, s.lms_service_url, token, erp=s.erp_service_url),
        fees_get(client, f"{s.payment_service_url}/api/payments/summary", token),
        _count(client, s.comm_service_url, "/api/comm/announcements", token),  # secondary: lenient
    )
    fees = fees or {}
    return {
        **counts,
        "exam_avg_pct": exam_avg,
        "announcements": announcements,
        "fees": {
            "total_billed": str(fees.get("total_billed", "0")),
            "total_collected": str(fees.get("total_collected", "0")),
            "outstanding": str(fees.get("outstanding", "0")),
            "paid_count": int(fees.get("paid_count", 0)),
            "pending_count": int(fees.get("pending_count", 0)),
        },
    }


async def build_academic(client, s: AnalyticsSettings, token: str, *, strict: bool = False) -> dict:
    counts, (perf, overall) = await asyncio.gather(
        enrollment_counts(client, s, token, strict=strict),
        _exam_performance(client, s.lms_service_url, token, erp=s.erp_service_url),
    )
    return {"enrollment": counts, "exam_performance": perf, "overall_avg_pct": overall}


async def build_platform(client, s: AnalyticsSettings, token: str) -> dict:
    """Platform-wide totals across EVERY school. Called by a superadmin whose token
    carries NO school, so the data-plane services return un-scoped (all-tenant) counts.

    Every figure here used to be read leniently, so a service that did not
    answer became "0 schools, ₹0 collected" with a 200. Each source is now read
    strictly; one that does not answer is named in ``unavailable`` and its
    figures stay zero, so the dashboard still renders what did answer and can
    say which numbers are missing rather than presenting the zeros as facts.
    """
    unavailable: list[str] = []

    async def source(name: str, call):
        try:
            return await call
        except Exception:  # noqa: BLE001 — DownstreamUnavailable, or an answer that was not JSON
            if name not in unavailable:
                unavailable.append(name)
            return None

    stats, students, staff, courses, fees = await asyncio.gather(
        source("tenancy", _get_strict(client, f"{s.tenancy_service_url}/api/tenancy/stats", token)),
        source("erp", _count_strict(client, s.erp_service_url, "/api/erp/students", token)),
        source("erp", _count_strict(client, s.erp_service_url, "/api/erp/staff", token)),
        source("lms", _count_strict(client, s.lms_service_url, "/api/lms/courses", token)),
        source("payments", _get_strict(client, f"{s.payment_service_url}/api/payments/summary", token)),
    )
    stats = stats or {}
    fees = fees or {}
    # ``users`` is PEOPLE, not memberships. Someone holding a role at two schools
    # is one platform user; reporting the membership count under "Platform Users
    # — across all tenants" double-counted them. ``memberships`` is kept beside
    # it so the Users screen and this card can be reconciled instead of merely
    # disagreeing.
    return {
        "schools": int(stats.get("schools", 0)),
        "active_schools": int(stats.get("active_schools", 0)),
        "archived_schools": int(stats.get("archived_schools", 0)),
        "users": int(stats.get("people", stats.get("members", 0))),
        "memberships": int(stats.get("members", 0)),
        "students": students or 0,
        "staff": staff or 0,
        "courses": courses or 0,
        "revenue": str(fees.get("total_collected", "0")),
        "billed": str(fees.get("total_billed", "0")),
        "outstanding": str(fees.get("outstanding", "0")),
        "invoices": int(fees.get("invoices", 0) or 0),
        # Sorted so the same outage reads the same way on every load.
        "unavailable": sorted(unavailable),
    }


async def build_finance(client, s: AnalyticsSettings, token: str) -> dict:
    fees = (await _get(client, f"{s.payment_service_url}/api/payments/summary", token)) or {}
    billed = float(fees.get("total_billed", 0) or 0)
    collected = float(fees.get("total_collected", 0) or 0)
    rate = round(100.0 * collected / billed, 1) if billed else 0.0
    return {
        "total_billed": str(fees.get("total_billed", "0")),
        "total_collected": str(fees.get("total_collected", "0")),
        "outstanding": str(fees.get("outstanding", "0")),
        "invoices": int(fees.get("invoices", 0)),
        "paid_count": int(fees.get("paid_count", 0)),
        "pending_count": int(fees.get("pending_count", 0)),
        "collection_rate_pct": rate,
    }
