"""Report engine — turns a (reportKey, scope, filters) request into the standard
report contract: summary cards + charts + a data table.

Live reports aggregate real domain data via the existing token-forwarded HTTP
fan-out (so cross-school isolation is enforced downstream by RLS). Reports for
modules that are not yet instrumented in the backend (attendance, library,
transport, hostel, certificate, support, api/service health, and the
monetary parts of subscription revenue) return a **representative** summary — a
deterministic, plausible projection derived from the school's real counts. Those
are flagged ``live: false`` so the UI badges them honestly; nothing is invented
as if it were real, audited data.

That last promise used not to hold. A handler was chosen by *category*, and most
handlers ignored which report in the category had been asked for, so 31 reports
across five categories returned a byte-identical body under distinct titles — all
flagged ``live``. Worse, several of those bodies were part invention: homework
"Submitted" was ``assigned * 0.72``, staff "Present Today" was ``total * 0.93``,
and communication "Read" carried the note "from read_at" for a field nothing
consulted. Reports whose subject the platform does not record at all — module
usage, actions split by role — now say so via
``_not_recorded`` rather than answering with the nearest data to hand or with
zeroes that would read as "none happened".

Filters were inert in the same way: no handler read ``ctx["filters"]``. They are
applied here now, and ``catalog.HONORED_FILTERS`` limits what the UI offers to
what is actually honoured.
"""

from __future__ import annotations

import hashlib
from datetime import date, datetime, timedelta, timezone

import httpx
from skolar_common.modules import MODULES

from app.aggregator import (
    _count,
    _get,
    _get_strict,
    build_academic,
    build_finance,
    build_platform,
    enrollment_counts,
)
from app.reports import academic_breakdowns, admission_reports, attendance_reports, comm_reports, fee_reports, homework_reports, staff_roster
from app.reports.catalog import ReportDef, category, get_report
from app.settings import AnalyticsSettings

Ctx = dict  # {client, settings, token, report, filters, counts, ...}


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _money(x) -> float:
    try:
        return round(float(x), 2)
    except (TypeError, ValueError):
        return 0.0


def _seed(*parts: object) -> int:
    """Deterministic non-random seed from the report key + scope, so representative
    numbers are stable across calls (no ``random``/debug counters)."""
    h = hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()
    return int(h[:8], 16)


def _pct(n: int, d: int) -> float:
    return round(100.0 * n / d, 1) if d else 0.0


def _card(label: str, value, note: str | None = None) -> dict:
    return {"label": label, "value": value, "note": note}


def _donut(title: str, segments: list[tuple[str, float]]) -> dict:
    return {"type": "donut", "title": title,
            "segments": [{"label": lbl, "value": val} for lbl, val in segments]}


def _bar(title: str, points: list[tuple[str, float]]) -> dict:
    return {"type": "bar", "title": title,
            "points": [{"label": lbl, "value": val} for lbl, val in points]}


def _line(title: str, points: list[tuple[str, float]]) -> dict:
    return {"type": "line", "title": title,
            "points": [{"label": lbl, "value": val} for lbl, val in points]}


def _months(n: int = 6) -> list[str]:
    names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    m = datetime.now(timezone.utc).month - 1
    return [names[(m - (n - 1) + i) % 12] for i in range(n)]


async def _page_total(client, base: str, path: str, token: str) -> int:
    return await _count(client, base, path, token)


async def _all_pages(client, url: str, token: str, cap: int = 2000) -> list[dict]:
    """Every row of a paged list, a hundred at a time, up to ``cap``."""
    out: list[dict] = []
    offset = 0
    while len(out) < cap:
        page = (await _get(client, url, token, {"limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else (page or [])
        out.extend(x for x in items if isinstance(x, dict))
        if len(items) < 100:
            break
        offset += 100
    return out


async def _list(client, base: str, path: str, token: str, limit: int = 50) -> list[dict]:
    data = await _get(client, f"{base}{path}", token, {"limit": limit})
    return (data or {}).get("items", []) if isinstance(data, dict) else []


async def _walk(client, url: str, token: str, params: dict | None = None, cap: int = 2000) -> tuple[list[dict], int]:
    """Every row of a paged list, a hundred at a time, up to ``cap``, with the
    total the service says matched. Strict: a service that does not answer is
    a 503, never an empty list a report would print as "0"."""
    out: list[dict] = []
    total = 0
    offset = 0
    while len(out) < cap:
        page = (await _get_strict(client, url, token, {**(params or {}), "limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else []
        out.extend(x for x in items if isinstance(x, dict))
        meta = page.get("meta") if isinstance(page, dict) else None
        total = int((meta or {}).get("total") or 0)
        if len(items) < 100:
            break
        offset += 100
    return out[:cap], max(total, len(out[:cap]))


# The activity log is read a page at a time for the requested range. It used to
# be one request for the newest 100 rows, with the date range applied to those —
# so a month-old range came back empty and a busy week was silently cut at 100.
# The cap keeps one report from walking an unbounded log; a report that hits it
# says so on its first card.
_ACTIVITY_CAP = 5000


async def _activity(ctx: Ctx, actions: tuple[str, ...] = ()) -> tuple[list[dict], int]:
    """Activity rows in the report's date range (newest first), at most
    ``_ACTIVITY_CAP``, and how many matched in all."""
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    params: dict = {}
    for name in ("date_from", "date_to"):
        if _f(ctx, name):
            params[name] = _f(ctx, name)
    if actions:
        params["action"] = list(actions)
    fetched, total = await _walk(c, f"{s.tenancy_service_url}/api/tenancy/activity", t, params, _ACTIVITY_CAP)
    # The service filters; these repeat it on the rows so a reply that ignored
    # a parameter can never widen what the report counts.
    rows = _filter_events(ctx, fetched)
    if actions:
        rows = [e for e in rows if e.get("action") in actions]
    # Walked to the end: the rows are the whole answer. Stopped at the cap: the
    # service's total is the count, and the rows are its newest part.
    return rows, (total if len(fetched) < total else len(rows))


def _cap_note(rows: list[dict], total: int) -> str | None:
    """The note for a count card when the walk stopped at the cap."""
    if total > len(rows):
        return f"breakdown covers the newest {len(rows):,} of {total:,}; narrow the dates"
    return None


# ---------------------------------------------------------------------------
# Filters
# ---------------------------------------------------------------------------
# Filters used to be inert: every report declared a set, the UI rendered the
# panel, `filtersApplied` echoed them back and the audit row recorded them —
# and no handler ever read ``ctx["filters"]``. Pressing Generate with a date
# range returned exactly the unfiltered numbers.
#
# They are applied here now, on the rows a handler already holds. What cannot be
# applied is not offered: catalog.HONORED_FILTERS lists, per category, the
# filters these helpers really honour, and that is what the catalog exposes to
# the UI. Adding a filter to a handler means adding it there too.


def _f(ctx: Ctx, name: str) -> str | None:
    """One filter value, or None when absent or blank."""
    raw = (ctx.get("filters") or {}).get(name)
    if raw is None:
        return None
    val = str(raw).strip()
    return val or None


def _in_range(when, date_from: str | None, date_to: str | None) -> bool:
    """``when`` is an ISO timestamp from a service; the bounds are YYYY-MM-DD.
    Comparing the first 10 characters keeps this correct without parsing, and an
    undated row is excluded only when a bound was actually asked for."""
    if not (date_from or date_to):
        return True
    if not when:
        return False
    day = str(when)[:10]
    if date_from and day < date_from:
        return False
    if date_to and day > date_to:
        return False
    return True


def _eq(value, wanted: str) -> bool:
    return str(value or "").strip().lower() == wanted.lower()


def _filter_events(ctx: Ctx, events: list[dict]) -> list[dict]:
    """Activity rows by date. There is deliberately no actor-role filter:
    ActivityLogOut carries ``actor_email`` and no role, so one would match
    nothing on every row."""
    date_from, date_to = _f(ctx, "date_from"), _f(ctx, "date_to")
    return [e for e in events if _in_range(e.get("created_at"), date_from, date_to)]


def _filter_schools(ctx: Ctx, schools: list[dict]) -> list[dict]:
    """Tenant rows by id/slug, plan and status."""
    school_id, plan, status = _f(ctx, "school_id"), _f(ctx, "plan"), _f(ctx, "status")
    out = schools
    if school_id:
        out = [x for x in out if str(x.get("id")) == school_id or _eq(x.get("slug"), school_id)]
    if plan:
        out = [x for x in out if _eq(x.get("plan") or "basic", plan)]
    if status:
        out = [x for x in out if _eq(x.get("status") or "active", status)]
    return out


def _schools_filtered(ctx: Ctx) -> bool:
    """True when a tenant filter narrowed the set — the platform-wide aggregate
    no longer describes the selection, so counts must come from the rows."""
    return any(_f(ctx, k) for k in ("school_id", "plan", "status"))


def _filter_staff(ctx: Ctx, staff: list[dict]) -> list[dict]:
    """By designation, department and status. The department is the one on the
    staff record's profile, where every staff form keeps it (BUG-234)."""
    return staff_roster.filter_roster(staff, {k: _f(ctx, k) for k in ("designation", "department", "status")})


def _placeholder(labels: list[str], note: str, why: str) -> dict:
    """A report with nothing truthful to show. Zeroes would read as "none
    happened", so the cards say why instead, and the result is flagged
    ``live: false`` so the UI badges it."""
    return {
        "summary": [_card(lbl, "—", note) for lbl in labels],
        "charts": [],
        "columns": [{"key": "note", "header": "Note"}],
        "rows": [{"note": why}],
        "live": False,
    }


def _not_recorded(labels: list[str], why: str) -> dict:
    """The platform genuinely does not store this. No service has the field or
    the table — collecting it would be a new feature, not a new query."""
    return _placeholder(labels, "not recorded", why)


def _not_aggregated(labels: list[str], why: str) -> dict:
    """The data exists in a service, but this engine does not join it yet.

    Kept distinct from ``_not_recorded`` deliberately. Telling a user their
    school's payroll "is not recorded" when PayrollRun rows exist is its own
    kind of wrong answer — as wrong as the invented numbers this replaced, just
    pointing the other way. The two claims are different and are said
    differently.
    """
    return _placeholder(labels, "not in this report yet", why)


# ---------------------------------------------------------------------------
# SCHOOL handlers
# ---------------------------------------------------------------------------
async def _h_attendance(ctx: Ctx) -> dict:
    """The Attendance reports from the attendance the school has marked
    (app/reports/attendance_reports.py); they were representative."""
    key = ctx["report"].key
    flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
    data = await attendance_reports.load(ctx["client"], ctx["settings"], ctx["token"], flt, staff=key == "attendance.staff")
    return attendance_reports.build(key, data)


async def _h_overview(ctx: Ctx) -> dict:
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    counts = ctx["counts"]
    fin = await build_finance(c, s, t)
    acad = await build_academic(c, s, t)
    ann = await _count(c, s.comm_service_url, "/api/comm/announcements", t)
    summary = [
        _card("Total Students", counts["students"]),
        _card("Staff", counts["staff"]),
        _card("Classes", counts["classes"]),
        _card("Fees Collected", f"₹{_money(fin.get('total_collected')):,.0f}"),
        _card("Outstanding Fees", f"₹{_money(fin.get('outstanding')):,.0f}"),
        # No exam held is no score, not 0.0% (as if everyone failed): Principal BUG-171.
        _card("Avg Exam Score", f"{acad.get('overall_avg_pct', 0)}%" if acad.get("exam_performance") else "—"),
        _card("Active Notices", ann),
        _card("Collection Rate", f"{fin.get('collection_rate_pct', 0)}%"),
    ]
    # The exams that have results, then the latest six of them: taking six
    # first left the chart empty when the first six had no marks yet, and the
    # names were cut to 16 letters ("Half Year…"); the portal wraps them
    # (Principal BUG-024).
    perf = [p for p in acad.get("exam_performance", []) if p.get("results", 1)][:6]
    charts = [
        # Empty when no exam has results: the portal says so instead of drawing
        # one dot at "—" (BUG-170); a lone one is shown as its figure.
        {**_line("Exam Performance", [(p["title"], p["avg_pct"]) for p in perf]), "unit": "pct", "max": 100},
        # Money owed in red, money in in green: Outstanding was drawn green,
        # which read as "all is well" (Principal BUG-182).
        {**_donut("Fees", [("Collected", _money(fin.get("total_collected"))),
                           ("Outstanding", _money(fin.get("outstanding")))]),
         "colors": ["#16a34a", "#e11d48"], "unit": "inr"},
    ]
    columns = [{"key": "metric", "header": "Metric"}, {"key": "value", "header": "Value", "align": "right"}]
    rows = [{"metric": card["label"], "value": str(card["value"])} for card in summary]
    return {"summary": summary, "charts": charts, "columns": columns, "rows": rows, "live": True}


# Grade bands, and the mark a result has to reach to count as a pass. Both are
# stated on the report rather than left implicit: the platform stores no grading
# policy, so this is the engine's stated convention, not the school's.
_PASS_MARK = 33.0
_GRADE_BANDS = (("A", 80.0), ("B", 60.0), ("C", 45.0), ("D", _PASS_MARK), ("F", 0.0))


async def _exam_percentages(c, s: AnalyticsSettings, t: str, cap: int = 25) -> list[float]:
    """Every individual result as a percentage.

    ``build_academic`` averages these away per exam; a grade distribution needs
    the marks themselves, so they are read here rather than invented.
    """
    exams = (await _get(c, f"{s.lms_service_url}/api/lms/exams", t, {"limit": 100})) or {}
    out: list[float] = []
    for ex in (exams.get("items", []) if isinstance(exams, dict) else [])[:cap]:
        res = (await _get(c, f"{s.lms_service_url}/api/lms/exams/{ex.get('id')}/results", t, {"limit": 100})) or {}
        try:
            max_marks = float(ex.get("max_marks") or 100) or 100.0
        except (TypeError, ValueError):
            max_marks = 100.0
        for r in (res.get("items", []) if isinstance(res, dict) else []):
            try:
                out.append(100.0 * float(r["marks_obtained"]) / max_marks)
            except (KeyError, TypeError, ValueError, ZeroDivisionError):
                continue
    return out


async def _h_academic(ctx: Ctx) -> dict:
    """The seven Academic reports.

    Exam results are real, but only in aggregate: the LMS records a mark per
    student per exam, with no class, section, subject or teacher attached. Six of
    the seven reports slice by exactly those missing dimensions, and all six used
    to return the same exam table flagged live. Two things were also invented
    outright — "Pass Percentage" was ``average + 12``, and Grade Distribution was
    the constant 22/34/26/12/6 regardless of any result on the platform.

    Both are now computed from the marks themselves, against a stated threshold.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key

    if key in academic_breakdowns.BUILDERS:
        # From the formal exams' marks, with the report's filters (BUG-197,
        # BUG-202, BUG-207, BUG-208, BUG-209).
        flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
        data = await academic_breakdowns.load(c, s, t, flt)
        return academic_breakdowns.BUILDERS[key](data, flt)

    if key in ("academic.teacher_subject_result", "academic.report_card"):
        # Exams carry subject_id and course_id, courses carry teacher_id and
        # section_id, and every result carries student_id — so these breakdowns
        # are all reachable, each via a join this engine does not make yet.
        return _not_aggregated(
            {"academic.teacher_subject_result": ["Teachers", "Subjects Taught", "Average by Teacher"],
             "academic.report_card": ["Report Cards", "Published", "Pending"]}[key],
            "Exams carry a subject and course, and courses carry a teacher and section, so this "
            "breakdown is available — this report does not join it yet. "
            "See “Exam Result Summary” and “Grade Distribution”.",
        )

    acad = await build_academic(c, s, t)
    perf = acad.get("exam_performance", [])
    overall = acad.get("overall_avg_pct", 0)
    total_results = sum(p.get("results", 0) for p in perf)

    if key == "academic.grade_distribution":
        pcts = await _exam_percentages(c, s, t)
        counts = {g: 0 for g, _ in _GRADE_BANDS}
        for v in pcts:
            for grade, floor in _GRADE_BANDS:
                if v >= floor:
                    counts[grade] += 1
                    break
        n = len(pcts)
        passed = sum(1 for v in pcts if v >= _PASS_MARK)
        return {
            "summary": [
                _card("Results Graded", n),
                _card("Average Score", f"{overall}%"),
                _card("Pass Percentage", f"{_pct(passed, n)}%", f"pass mark {_PASS_MARK:g}%"),
            ],
            "charts": [{**_donut("Grade Distribution", [(g, counts[g]) for g, _ in _GRADE_BANDS]), "unit": "count", "countNoun": "result"}],
            "columns": [{"key": "grade", "header": "Grade"},
                        {"key": "band", "header": "Band"},
                        {"key": "count", "header": "Results", "align": "right"},
                        {"key": "share", "header": "Share %", "align": "right"}],
            "rows": [{"grade": g, "band": f"≥ {floor:g}%" if floor else f"< {_PASS_MARK:g}%",
                      "count": counts[g], "share": f"{_pct(counts[g], n)}%"}
                     for g, floor in _GRADE_BANDS],
            "live": True,
        }

    # academic.exam_result_summary — per exam, which is the grain the data has.
    return {
        "summary": [
            _card("Average Score", f"{overall}%"),
            _card("Exams", len(perf)),
            _card("Results Recorded", total_results),
            _card("Graded Exams", sum(1 for p in perf if p.get("results", 0) > 0)),
        ],
        # Exams with results, by their whole names, on a 0-100 scale with each
        # figure on its bar; a "—" bar at 0 stood in for none (Principal BUG-031).
        "charts": [{**_bar("Exam-wise Average", [(p["title"], p["avg_pct"]) for p in perf if p.get("results", 0) > 0]),
                    "unit": "pct", "max": 100}],
        "columns": [
            {"key": "exam", "header": "Exam"},
            {"key": "avg", "header": "Avg %", "align": "right"},
            {"key": "results", "header": "Results", "align": "right"},
        ],
        "rows": [{"exam": p["title"], "avg": f"{p['avg_pct']}%", "results": p.get("results", 0)} for p in perf],
        "live": True,
    }


async def _h_fees(ctx: Ctx) -> dict:
    """Each Fees report from the school's invoices, receipts and refunds
    (app/reports/fee_reports.py). They were one pending-invoice list under six
    titles, with an invented overdue split, monthly line and payment-mode mix
    (Principal BUG-219 to BUG-223)."""
    key = ctx["report"].key
    flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
    data = await fee_reports.load(ctx["client"], ctx["settings"], ctx["token"], flt, refunds=key == "fees.refund")
    return fee_reports.BUILDERS[key](data)


async def _h_homework(ctx: Ctx) -> dict:
    """The six Homework reports, from the homework set in the ERP
    (app/reports/homework_reports.py). They counted LMS course assignments, "first
    10" courses, under one table for every title, and four read nothing
    (Principal BUG-272, BUG-274, BUG-275)."""
    key = ctx["report"].key
    flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
    data = await homework_reports.load(ctx["client"], ctx["settings"], ctx["token"], flt, student=key == "homework.student_history")
    return homework_reports.BUILDERS[key](data)


async def _h_communication(ctx: Ctx) -> dict:
    """The six Communication reports.

    The comm service records what was sent and what is unread. It tracks no
    delivery or read receipts, so "Delivered" was ``sent * 0.94`` and "Read" was
    ``delivered * 0.61`` — the latter even carried the note "from read_at", a
    field it never consulted. Those two are gone from the live reports, and the
    reports whose whole subject is delivery say it is not tracked.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key

    if key in comm_reports.BUILDERS:
        # From the school's send log (app/reports/comm_reports.py; BUG-284).
        flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
        return comm_reports.BUILDERS[key](await comm_reports.load(c, s, t, flt))

    ann = await _count(c, s.comm_service_url, "/api/comm/announcements", t)
    ann_rows = await _list(c, s.comm_service_url, "/api/comm/announcements", t, 30)
    audience = _f(ctx, "audience")
    if audience:
        # "school" for everyone, or the role it went to (parent, student, teacher, staff): BUG-282.
        ann_rows = [a for a in ann_rows if _eq(a.get("audience_type") or "school", audience) or _eq(a.get("audience_value") or "", audience)]
    unread = await _get(c, f"{s.comm_service_url}/api/comm/messages/unread-count", t)
    unread_n = (unread or {}).get("count", 0) if isinstance(unread, dict) else 0

    # Each report's cards are its own: Message Activity and Unread Messages
    # showed "Announcements Sent" (Principal BUG-276).
    if key == "comm.unread_messages":
        notes = await _get(c, f"{s.comm_service_url}/api/comm/notifications/unread-count", t)
        notes_n = (notes or {}).get("count", 0) if isinstance(notes, dict) else 0
        return {
            "summary": [_card("Unread Messages", unread_n), _card("Unread Notifications", notes_n)],
            "charts": [],
            "columns": [{"key": "metric", "header": "Metric"}, {"key": "value", "header": "Value", "align": "right"}],
            "rows": [{"metric": "Unread messages", "value": unread_n}, {"metric": "Unread notifications", "value": notes_n}],
            "live": True,
        }

    if key == "comm.message_activity":
        convs = await _list(c, s.comm_service_url, "/api/comm/conversations", t, 100)
        from datetime import datetime, timedelta, timezone
        week = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
        recent = [x for x in convs if str(x.get("last_message_at") or "") >= week[:19]]
        by_month: dict[str, int] = {}
        for x in convs:
            m = str(x.get("last_message_at") or "")[:7]
            if m:
                by_month[m] = by_month.get(m, 0) + 1
        return {
            "summary": [_card("Conversations", len(convs)), _card("Active This Week", len(recent)), _card("Unread Messages", unread_n)],
            "charts": [_bar("Conversations by last message", sorted(by_month.items())[-12:])] if by_month else [],
            "columns": [{"key": "with", "header": "Conversation with"}, {"key": "last", "header": "Last message"}],
            "rows": [{"with": x.get("other_name") or "—", "last": str(x.get("last_message_at") or "")[:16].replace("T", " ") or "—"} for x in convs],
            "live": True,
        }

    from collections import Counter
    by_audience = Counter((a.get("audience_type") or "all") for a in ann_rows)

    # comm.announcement_delivery — what was sent, to whom. Delivery itself is
    # not tracked, so the report covers dispatch only.
    return {
        "summary": [
            _card("Announcements Sent", ann),
            _card("Listed", len(ann_rows)),
            _card("Audiences Reached", len(by_audience)),
            _card("Delivery Tracking", "—", "not tracked"),
        ],
        # Nothing sent, no chart: a "—" slice at 0% read as broken (BUG-283).
        "charts": [{**_donut("By Audience", list(by_audience.items())), "unit": "count", "countNoun": "announcement"}] if by_audience else [],
        "columns": [{"key": "title", "header": "Announcement"}, {"key": "audience", "header": "Audience"}],
        "rows": [{"title": a.get("title", "—"), "audience": a.get("audience_type", "all")} for a in ann_rows],
        "live": True,
    }


async def _h_staff(ctx: Ctx) -> dict:
    """The seven Staff / HR reports.

    The ERP holds the roster — name, designation, department, status. It holds
    no attendance, leave, payroll or timetable load, so "Present Today" was
    ``total * 0.93``. All seven reports returned that same body flagged live.
    The roster-backed ones are now real and the rest say what is missing.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key

    if key == "staff.attendance":
        flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
        data = await attendance_reports.load(c, s, t, flt, staff=True)
        return attendance_reports.build("attendance.staff", data)
    if key == "staff.payroll":
        return await _staff_payroll(ctx)

    if key in ("staff.leave", "staff.workload", "staff.subject_allocation", "staff.marks_entry_pending"):
        # AttendanceRecord, LeaveRequest and PayrollRun are all real ERP tables,
        # and teaching load is reachable through Course.teacher_id — none of it
        # is missing, it is simply not joined here.
        return _not_aggregated(
            {"staff.leave": ["Leaves Taken", "Pending Requests", "Balance"],
             "staff.workload": ["Periods / Week", "Avg Load", "Overloaded"],
             "staff.subject_allocation": ["Subjects Allocated", "Unallocated", "Teachers"],
             "staff.marks_entry_pending": ["Pending Entries", "Teachers Affected", "Exams Affected"]}[key],
            "The ERP records staff attendance, leave and payroll, and courses carry a teacher, "
            "but this report does not read them yet. See “Department-wise Staff” for the "
            "roster breakdown it does read.",
        )

    roster = await _all_pages(c, f"{s.erp_service_url}/api/erp/staff", t)
    staff = _filter_staff(ctx, roster)
    # Counted from the rows read, filtered or not.
    total = len(staff)
    numbers = staff_roster.employee_numbers(roster)

    # Grouped by designation, not department: ``department`` is a column on
    # SchoolClass, and StaffOut has no such field — so the old "Department-wise
    # Staff" chart put every member of staff in one bucket called "General" and
    # the table's Department column was "General" on every row.
    from collections import Counter
    # One designation however it was typed: "Teacher" and "teacher" were two
    # (Principal BUG-233). Shown as first written.
    shown: dict[str, str] = {}
    for x in staff:
        d = staff_roster.designation(x)
        if d:
            shown.setdefault(d.lower(), d)
    by_designation = Counter(shown[staff_roster.designation(x).lower()] for x in staff if staff_roster.designation(x))
    # The department each record actually has, read where the staff forms keep
    # it (profile.department), each once however it was typed (BUG-234).
    dept_shown: dict[str, str] = {}
    for x in staff:
        d = staff_roster.department(x)
        if d:
            dept_shown.setdefault(d.lower(), d)
    by_department = Counter(dept_shown[staff_roster.department(x).lower()] for x in staff if staff_roster.department(x))
    no_department = sum(1 for x in staff if not staff_roster.department(x))

    def name(x: dict) -> str:
        last = x.get("last_name")
        last = "" if last in (None, "None", "none") else last
        return f"{x.get('first_name') or ''} {last}".strip() or "—"

    return {
        "summary": [
            _card("Total Staff", total),
            # No staff, no designations (BUG-239).
            _card("Designations", len(by_designation) if total else 0),
            _card("Largest Group", by_designation.most_common(1)[0][0] if by_designation else "—"),
            _card("Departments", len(by_department) if by_department else "—",
                  (f"{no_department} without one" if no_department else None) if by_department
                  else ("set one on each record under Staff > Edit" if staff else None)),
        ],
        "charts": [c for c in (
            _bar("Staff by Department", list(by_department.most_common(8))) if by_department else None,
            _bar("Staff by Designation", list(by_designation.most_common(8))) if by_designation else None,
        ) if c],
        "columns": [
            {"key": "employee_no", "header": "Employee No"},
            {"key": "name", "header": "Name"}, {"key": "designation", "header": "Designation"},
            {"key": "department", "header": "Department"},
            {"key": "status", "header": "Status"},
        ],
        "rows": [{
            "employee_no": numbers.get(str(x.get("id"))) or "—",
            "name": name(x),
            "designation": staff_roster.designation(x) or "—",
            "department": staff_roster.department(x) or "Not set",
            "status": "Active" if (x.get("status") or "active") == "active" else str(x.get("status")).capitalize(),
        } for x in sorted(staff, key=lambda x: name(x).lower())[:500]],
        "live": True,
    }


async def _staff_payroll(ctx: Ctx) -> dict:
    """Payroll runs as the ERP keeps them: month, staff paid, net total."""
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    runs = (await _get(c, f"{s.erp_service_url}/api/erp/hr/payroll/runs", t)) or []
    runs = runs if isinstance(runs, list) else []
    rows = [{"month": r.get("month"), "status": r.get("status") or "", "staff": int(r.get("staff_count") or 0),
             "net": round(float(r.get("total_net") or 0), 2)} for r in runs]
    latest = rows[0] if rows else None
    return {
        "summary": [_card("Payroll runs", len(rows)),
                    _card("Latest month", latest["month"] if latest else "—"),
                    _card("Latest net paid", f"₹{latest['net']:,.0f}" if latest else "—")],
        "charts": [_bar("Net pay by month", [(r["month"], r["net"]) for r in reversed(rows[:12])])] if rows else [],
        "columns": [{"key": "month", "header": "Month"}, {"key": "status", "header": "Status"},
                    {"key": "staff", "header": "Staff", "align": "right"}, {"key": "net", "header": "Net pay (₹)", "align": "right"}],
        "rows": rows, "live": True,
    }


async def _h_admission(ctx: Ctx) -> dict:
    """Each Admission report from the school's admission applications
    (app/reports/admission_reports.py). All seven showed one funnel computed
    from the students on roll (Principal BUG-226, BUG-227, BUG-232)."""
    flt = {k: v for k, v in (ctx.get("filters") or {}).items() if v not in (None, "")}
    data = await admission_reports.load(ctx["client"], ctx["settings"], ctx["token"], flt)
    return admission_reports.BUILDERS[ctx["report"].key](data)


# ---------------------------------------------------------------------------
# PLATFORM handlers
# ---------------------------------------------------------------------------
_TENANT_COLUMNS = [
    {"key": "name", "header": "School"}, {"key": "slug", "header": "Slug"},
    {"key": "plan", "header": "Plan"}, {"key": "status", "header": "Status"},
]


def _tenant_rows(schools: list[dict]) -> list[dict]:
    return [{
        "name": x.get("name", "—"), "slug": x.get("slug", "—"),
        "plan": x.get("plan", "basic"), "status": x.get("status", "active"),
    } for x in schools]


async def _h_platform_overview(ctx: Ctx) -> dict:
    """The six Platform Overview reports.

    They used to share one body: every report in the category returned the same
    six cards, the same two charts and the same six-row table, under six titles
    and all flagged ``live``. Each now answers its own question from the tenant
    list and the platform aggregate, and Growth — which has no history behind it,
    only a deterministic spread of today's count — no longer claims to be live.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key
    plat = await build_platform(c, s, t)
    schools = _filter_schools(ctx, await _list(c, s.tenancy_service_url, "/api/tenancy/schools", t, 100))
    active_rows = [x for x in schools if _eq(x.get("status") or "active", "active")]
    inactive_rows = [x for x in schools if not _eq(x.get("status") or "active", "active")]

    # A filter narrows the tenant list, so the platform-wide aggregate stops
    # describing the selection — count the rows instead.
    if _schools_filtered(ctx):
        total, active = len(schools), len(active_rows)
    else:
        total, active = plat.get("schools", 0), plat.get("active_schools", 0)
    inactive = max(0, total - active)

    if key == "platform.active_schools":
        return {
            "summary": [
                _card("Active Schools", active),
                _card("Total Schools", total),
                _card("Share Active", f"{_pct(active, total)}%"),
            ],
            "charts": [_donut("School Status", [("Active", active), ("Inactive", inactive)])],
            "columns": _TENANT_COLUMNS, "rows": _tenant_rows(active_rows), "live": True,
        }

    if key == "platform.inactive_schools":
        return {
            "summary": [
                _card("Inactive Schools", inactive),
                _card("Total Schools", total),
                _card("Share Inactive", f"{_pct(inactive, total)}%"),
            ],
            "charts": [_donut("School Status", [("Inactive", inactive), ("Active", active)])],
            "columns": _TENANT_COLUMNS, "rows": _tenant_rows(inactive_rows), "live": True,
        }

    if key == "platform.total_users":
        users, students, staff = plat.get("users", 0), plat.get("students", 0), plat.get("staff", 0)
        # `users` counts memberships on the control plane; students and staff are
        # domain records. The remainder is whoever holds a membership without
        # being either — it is not a fourth population, so it is labelled plainly.
        other = max(0, users - students - staff)
        return {
            "summary": [
                _card("Total Users", users), _card("Students", students),
                _card("Teachers & Staff", staff),
                _card("Avg Users / School", round(users / total, 1) if total else 0),
            ],
            "charts": [_donut("User Composition", [("Students", students), ("Staff", staff), ("Other members", other)])],
            "columns": [{"key": "group", "header": "Group"}, {"key": "count", "header": "Count", "align": "right"}],
            "rows": [{"group": g, "count": n} for g, n in
                     [("Students", students), ("Teachers & Staff", staff), ("Other members", other)]],
            "live": True,
        }

    if key == "platform.growth":
        # No historical series is stored anywhere, so this spreads today's total
        # backwards deterministically. That is a shape, not a measurement.
        points = list(zip(_months(6), _spread(total, 6, _seed("growth"), rising=True)))
        return {
            "summary": [
                _card("Schools Today", total),
                _card("Months Shown", len(points)),
                _card("Trend", "projected", "no history stored"),
            ],
            "charts": [_line("Growth (schools)", points)],
            "columns": [{"key": "month", "header": "Month"}, {"key": "schools", "header": "Schools", "align": "right"}],
            "rows": [{"month": m, "schools": round(v)} for m, v in points],
            "live": False,
        }

    if key == "platform.tenant_health":
        from collections import Counter
        by_plan = Counter((x.get("plan") or "basic") for x in schools)
        return {
            "summary": [
                _card("Active Share", f"{_pct(active, total)}%"),
                _card("Inactive Tenants", inactive),
                _card("Plans in Use", len(by_plan)),
                _card("Avg Students / School", round(plat.get("students", 0) / total, 1) if total else 0),
            ],
            "charts": [
                _donut("School Status", [("Active", active), ("Inactive", inactive)]),
                _donut("By Plan", list(by_plan.items()) or [("—", 0)]),
            ],
            "columns": _TENANT_COLUMNS, "rows": _tenant_rows(schools), "live": True,
        }

    # platform.total_schools — the headline count, with the tenants behind it.
    return {
        "summary": [
            _card("Total Schools", total), _card("Active Schools", active),
            _card("Inactive Schools", inactive), _card("Plans in Use", len({(x.get("plan") or "basic") for x in schools})),
        ],
        "charts": [_donut("School Status", [("Active", active), ("Inactive", inactive)])],
        "columns": _TENANT_COLUMNS, "rows": _tenant_rows(schools), "live": True,
    }


async def _h_tenants(ctx: Ctx) -> dict:
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    schools = _filter_schools(ctx, await _list(c, s.tenancy_service_url, "/api/tenancy/schools", t, 100))
    from collections import Counter
    by_plan = Counter((x.get("plan") or "basic") for x in schools)
    by_status = Counter((x.get("status") or "active") for x in schools)
    summary = [
        _card("Total Schools", len(schools)),
        _card("Active", by_status.get("active", 0)),
        _card("Suspended", by_status.get("suspended", 0)),
        _card("Plans", len(by_plan)),
    ]
    if ctx["report"].key == "tenants.by_plan":
        charts = [_donut("Schools by Plan", list(by_plan.items()))]
    elif ctx["report"].key == "tenants.by_status":
        charts = [_donut("Schools by Status", list(by_status.items()))]
    else:
        charts = [_donut("By Plan", list(by_plan.items())), _donut("By Status", list(by_status.items()))]
    columns = [
        {"key": "name", "header": "School"}, {"key": "slug", "header": "Slug"},
        {"key": "plan", "header": "Plan"}, {"key": "status", "header": "Status"},
    ]
    rows = [{"name": x.get("name", "—"), "slug": x.get("slug", "—"), "plan": x.get("plan", "basic"), "status": x.get("status", "active")} for x in schools]
    return {"summary": summary, "charts": charts, "columns": columns, "rows": rows, "live": True}


async def _h_subscription(ctx: Ctx) -> dict:
    """The Subscription & Revenue reports, from what schools really pay the platform.

    They used to price every school at a hardcoded ₹4,900 / 12,900 / 29,900 by
    plan name, count trials as paying and label the result "representative".
    The control plane's /api/cp/revenue now answers instead: each plan's own
    price (per student where the plan says so), only paying subscriptions in
    MRR, and the payments the super admin has recorded. It runs on the central
    server beside tenancy (CP_ENABLED), so it is reached at tenancy's address.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key
    data = await _get(c, f"{s.tenancy_service_url}/api/cp/revenue", t)
    if not isinstance(data, dict) or "schools" not in data:
        return _placeholder(["MRR", "ARR", "Paying Schools", "On Trial"], "unavailable", (
            "The control plane, which holds plan prices and school payments, did not answer. "
            "Nothing is shown rather than a guess; retry in a moment."
        ))
    if key == "subscription.upgrade_downgrade":
        return _not_recorded(["Upgrades", "Downgrades"], (
            "A school's plan is stored as it is now; no history of plan changes is kept, "
            "so upgrades and downgrades cannot be listed."
        ))

    def rupees(paise) -> str:
        return f"₹{(paise or 0) / 100:,.0f}"

    # Archived schools have left the platform. The filters match on the
    # tenancy row shape (id / slug / plan / status), so the rows are put in it.
    rows = [r for r in data["schools"] if r.get("status") != "archived"]
    keep = {x["id"] for x in _filter_schools(ctx, [
        {"id": r["school_id"], "slug": r["slug"], "plan": r["plan_code"], "status": r["status"]}
        for r in rows
    ])}
    rows = [r for r in rows if r["school_id"] in keep]
    paying = [r for r in rows if r.get("counts_in_mrr")]
    trial = [r for r in rows if r.get("subscription_status") == "trialing"]
    overdue = [r for r in rows if r.get("payment_status") == "overdue"]
    mrr = sum(r.get("monthly_price") or 0 for r in paying)
    base = [
        _card("MRR", rupees(mrr), "paying schools only; trials excluded"),
        _card("ARR", rupees(mrr * 12), "MRR x 12"),
        _card("Paying Schools", len(paying)),
    ]

    want_plan = _f(ctx, "plan")
    per_plan = []
    for p in data.get("plans", []):
        if want_plan and not _eq(p.get("code"), want_plan):
            continue
        on = [r for r in rows if r["plan_code"] == p["code"]]
        plan_mrr = sum(r.get("monthly_price") or 0 for r in on if r.get("counts_in_mrr"))
        per_plan.append({
            "plan": p["name"], "schools": len(on),
            "paid": sum(1 for r in on if r.get("counts_in_mrr")),
            "trial": sum(1 for r in on if r.get("subscription_status") == "trialing"),
            "mrr": plan_mrr,
        })

    def right(k: str, h: str) -> dict:
        return {"key": k, "header": h, "align": "right"}

    school_cols = [
        {"key": "name", "header": "School"}, {"key": "plan", "header": "Plan"},
        {"key": "subscription", "header": "Subscription"},
        {"key": "period_end", "header": "Paid Until"}, right("price", "Price / Month"),
        {"key": "payment", "header": "Payment"}, {"key": "last_paid", "header": "Last Payment"},
    ]

    def school_rows(items: list[dict]) -> list[dict]:
        return [{
            "name": r["name"], "plan": r["plan_name"], "subscription": r["subscription_status"],
            "period_end": r.get("period_end") or "—", "price": rupees(r.get("monthly_price")),
            "payment": (r.get("payment_status") or "").replace("_", " "),
            "last_paid": r.get("last_paid_on") or "—",
        } for r in sorted(items, key=lambda r: r.get("period_end") or "9999")]

    def listing(card: dict, items: list[dict], chart: dict) -> dict:
        return {"summary": [*base, card], "charts": [chart], "columns": school_cols,
                "rows": school_rows(items), "live": True}

    by_payment = _donut("Schools by Payment Status", [
        (label, sum(1 for r in rows if r.get("payment_status") == k))
        for k, label in (("paid", "Paid"), ("due_soon", "Due soon"), ("overdue", "Overdue"),
                         ("trial", "Trial"), ("not_set", "Not set"), ("cancelled", "Cancelled"))
    ])

    # Each report answers its own question from the same figures.
    if key == "subscription.trial_ending":
        soon = [r for r in trial if r.get("expiring") or r.get("expired")]
        return listing(_card("Trials Ending (30 days)", len(soon)), trial,
                       _donut("Trials", [("Ending or ended", len(soon)),
                                         ("Later", len(trial) - len(soon))]))
    if key == "subscription.renewal_due":
        due = [r for r in rows if r.get("expiring") or r.get("expired")]
        expired = sum(1 for r in due if r.get("expired"))
        return listing(_card("Already Expired", expired), due,
                       _donut("Renewals", [("Within 30 days", len(due) - expired),
                                           ("Expired", expired)]))
    if key == "subscription.payment_failed":
        # Payments are recorded by hand, so nothing "fails"; unpaid past the
        # paid-until date (or marked past due) is what this can truthfully list.
        owed = sum(r.get("amount_due") or 0 for r in overdue)
        return listing(_card("Overdue (a month each)", rupees(owed)), overdue, by_payment)
    if key == "subscription.churn_risk":
        gone = ("cancelled", "expired")
        risk = [r for r in rows
                if r.get("payment_status") == "overdue" or r.get("subscription_status") in gone]
        return listing(_card("At Risk", len(risk)), risk, by_payment)
    if key == "subscription.mrr":
        avg = mrr // len(paying) if paying else 0
        return {"summary": [*base, _card("Avg per Paying School", rupees(avg))],
                "charts": [_bar("MRR by Plan (₹)", [(p["plan"], round(p["mrr"] / 100))
                                                    for p in per_plan])],
                "columns": [{"key": "plan", "header": "Plan"}, right("paid", "Paying"),
                            right("mrr", "MRR")],
                "rows": [{"plan": p["plan"], "paid": p["paid"], "mrr": rupees(p["mrr"])}
                         for p in per_plan],
                "live": True}
    if key == "subscription.arr":
        avg = mrr * 12 // len(paying) if paying else 0
        return {"summary": [*base, _card("Avg ARR per Paying School", rupees(avg))],
                "charts": [_bar("ARR by Plan (₹)", [(p["plan"], round(p["mrr"] * 12 / 100))
                                                    for p in per_plan])],
                "columns": [{"key": "plan", "header": "Plan"}, right("paid", "Paying"),
                            right("arr", "ARR")],
                "rows": [{"plan": p["plan"], "paid": p["paid"], "arr": rupees(p["mrr"] * 12)}
                         for p in per_plan],
                "live": True}
    # subscription.plan_wise — every plan, with paying and trial schools apart.
    return {
        "summary": [*base, _card("On Trial", len(trial))],
        "charts": [_donut("Schools by Plan", [(p["plan"], p["schools"]) for p in per_plan]
                          or [("—", 0)])],
        "columns": [{"key": "plan", "header": "Plan"}, right("schools", "Schools"),
                    right("paid", "Paying"), right("trial", "Trial"), right("mrr", "MRR")],
        "rows": [{**p, "mrr": rupees(p["mrr"])} for p in per_plan],
        "live": True,
    }


async def _h_module_usage(ctx: Ctx) -> dict:
    """The six Module Usage reports.

    Module Adoption used to print a constant table — "Academics 98%, AI Tutor
    41%" — with a Schools column of ``n * pct / 100``, invented numbers in the
    shape of a measurement. It now reads which modules each school's plan
    actually switches on: ``schools.modules``, pushed down from the control
    plane's plan (control-plane policy.modules_for) and enforced by server.py's
    module guard. NULL there means every module; an empty list means the core
    ERP only, which every school has whatever its plan, so it is not listed.

    Enabled is not used: nothing records how much a school uses a module, so
    the usage reports say that instead of answering.
    """
    c, s, t = ctx["client"], ctx["settings"], ctx["token"]
    key = ctx["report"].key

    if key != "module.adoption":
        return _not_recorded(
            {"module.feature_usage": ["Features Used", "Most Used", "Least Used"],
             "module.low_usage": ["Low-usage Schools", "Modules Affected", "Median Usage"],
             "module.smart_board": ["Sessions", "Schools Using", "Hours"],
             "module.ai_tutor": ["Conversations", "Schools Using", "Avg Session"],
             "module.online_class": ["Classes Held", "Schools Using", "Attendance"]}[key],
            "Per-module usage is not instrumented anywhere on the platform: what is "
            "recorded is which modules each school's plan switches on. See “Module "
            "Adoption Report” for that.",
        )

    # Archived tenants are soft-deleted; "schools on the platform" excludes them.
    schools, _ = await _walk(c, f"{s.tenancy_service_url}/api/tenancy/schools", t,
                             {"include_archived": "false"})
    schools = _filter_schools(ctx, schools)
    n = len(schools)
    every = [x for x in schools if not isinstance(x.get("modules"), list)]
    limited = [set(x["modules"]) for x in schools if isinstance(x.get("modules"), list)]

    rows = []
    for m in MODULES:
        enabled = len(every) + sum(1 for keys in limited if m.key in keys)
        rows.append({"module": m.label, "area": m.category, "schools": enabled, "share": f"{_pct(enabled, n)}%"})
    rows.sort(key=lambda r: (-r["schools"], r["module"]))
    return {
        "summary": [
            _card("Schools", n, "archived excluded"),
            _card("Every Module", len(every), "plan sets no module limit"),
            _card("Limited Plans", len(limited), "plan lists its modules"),
            _card("Module Usage", "—", "not recorded"),
        ],
        "charts": [_bar("Schools with the Module Enabled (%)", [(r["module"], _pct(r["schools"], n)) for r in rows])],
        "columns": [{"key": "module", "header": "Module"}, {"key": "area", "header": "Area"},
                    {"key": "schools", "header": "Schools Enabled", "align": "right"},
                    {"key": "share", "header": "% of Schools", "align": "right"}],
        "rows": rows,
        "live": True,
    }


# Only what ActivityLogOut actually carries. It used to also print "Actor Role"
# and "IP"; the activity log has neither field, so both columns were "—" on
# every row of every security report.
_AUDIT_COLUMNS = [
    {"key": "action", "header": "Action"}, {"key": "actor", "header": "Actor"},
    {"key": "target", "header": "Target"}, {"key": "when", "header": "When"},
]

# Actions that change who can do what.
_PERMISSION_WORDS = ("perm", "role", "lock", "member", "grant", "revoke")


def _audit_rows(events: list[dict]) -> list[dict]:
    return [{
        "action": e.get("action", "—"), "actor": e.get("actor_email") or "—",
        "target": f"{e.get('target_type', '')} {e.get('target_id', '')}".strip() or "—",
        "when": (e.get("created_at") or "")[:19].replace("T", " "),
    } for e in events[:60]]


# What the auth service writes to the activity log (auth-service
# services/audit.py): the email signed in with or TRIED — never whether it
# exists — and the caller's IP and browser in ``detail``.
_SIGN_IN, _SIGN_IN_FAILED, _SIGN_OUT = "auth.login", "auth.login_failed", "auth.logout"

# "Suspicious" is deliberately one plain rule, stated on the report: half of
# what the sign-in limiter locks out at (auth-service routes/auth.py: 10 failures
# per account in 15 minutes, 20 per IP in 5), counted over the whole period
# picked rather than a sliding window. It points at accounts worth a look; it is
# not a verdict.
_SUSPICIOUS_ACCOUNT_FAILS = 5
_SUSPICIOUS_IP_FAILS = 10

# Sign-ins that leave no failed-attempt row, so the failure figures never
# claim to cover them.
_FAILED_NOT_LOGGED = "failed school-ID sign-ins are not logged"

_SIGN_IN_COLUMNS = [
    {"key": "when", "header": "When"}, {"key": "event", "header": "Event"},
    {"key": "account", "header": "Account"}, {"key": "ip", "header": "IP"},
]
_EVENT_WORDS = {_SIGN_IN: "Signed in", _SIGN_IN_FAILED: "Failed sign-in", _SIGN_OUT: "Signed out"}


def _when(e: dict) -> str:
    return (e.get("created_at") or "")[:19].replace("T", " ")


def _ip(e: dict) -> str | None:
    detail = e.get("detail")
    ip = detail.get("ip") if isinstance(detail, dict) else None
    return str(ip) if ip else None


def _sign_in_rows(events: list[dict]) -> list[dict]:
    return [{
        "when": _when(e), "event": _EVENT_WORDS.get(e.get("action"), e.get("action") or "—"),
        "account": e.get("actor_email") or "—", "ip": _ip(e) or "—",
    } for e in events[:200]]


def _by_day(events: list[dict]) -> list[tuple[str, float]]:
    """Events per UTC day, oldest first (the rows arrive newest first)."""
    from collections import Counter
    days = Counter(str(e.get("created_at") or "")[:10] for e in events if e.get("created_at"))
    return sorted(days.items())


async def _h_sign_ins(ctx: Ctx) -> dict:
    """Login Activity, Failed Login and Suspicious Activity, from the sign-in
    events the auth service writes to the activity log.

    These three used to say sign-ins were "not recorded anywhere on the
    platform". They have been since the auth service began auditing them
    (auth.login, auth.login_failed, auth.logout); the reports had not been
    pointed at them.
    """
    from collections import Counter, defaultdict

    key = ctx["report"].key

    if key == "security.login_activity":
        events, total = await _activity(ctx, (_SIGN_IN, _SIGN_IN_FAILED, _SIGN_OUT))
        ins = [e for e in events if e.get("action") == _SIGN_IN]
        fails = [e for e in events if e.get("action") == _SIGN_IN_FAILED]
        outs = [e for e in events if e.get("action") == _SIGN_OUT]
        days = dict(_by_day(ins))
        return {
            "summary": [
                _card("Sign-ins", len(ins), _cap_note(events, total)),
                _card("Distinct Accounts", len({e.get("actor_email") for e in ins if e.get("actor_email")})),
                _card("Failed Attempts", len(fails), _FAILED_NOT_LOGGED),
                _card("Sign-outs", len(outs)),
                _card("Last Sign-in", _when(ins[0]) if ins else "—"),
            ],
            "charts": [_bar("Sign-ins by Day", list(days.items()))] if days else [],
            "columns": _SIGN_IN_COLUMNS, "rows": _sign_in_rows(events), "live": True,
        }

    if key == "security.failed_login":
        fails, total = await _activity(ctx, (_SIGN_IN_FAILED,))
        accounts = Counter(e.get("actor_email") or "—" for e in fails)
        return {
            "summary": [
                _card("Failed Attempts", total, _cap_note(fails, total) or _FAILED_NOT_LOGGED),
                _card("Accounts Tried", len(accounts)),
                _card("Distinct IPs", len({_ip(e) for e in fails if _ip(e)})),
                _card("Most Tried", accounts.most_common(1)[0][0] if accounts else "—"),
            ],
            "charts": [c for c in (
                _bar("Failed Sign-ins by Day", _by_day(fails)) if fails else None,
                _bar("Most Tried Accounts", accounts.most_common(8)) if fails else None,
            ) if c],
            "columns": _SIGN_IN_COLUMNS, "rows": _sign_in_rows(fails), "live": True,
        }

    # security.suspicious
    events, total = await _activity(ctx, (_SIGN_IN, _SIGN_IN_FAILED))
    fails = [e for e in events if e.get("action") == _SIGN_IN_FAILED]
    last_ok: dict[str, str] = {}
    for e in events:  # newest first: the first success seen per account is its latest
        if e.get("action") == _SIGN_IN and e.get("actor_email"):
            last_ok.setdefault(e["actor_email"], str(e.get("created_at") or ""))
    by_account: dict[str, list[dict]] = defaultdict(list)
    by_ip: dict[str, list[dict]] = defaultdict(list)
    for e in fails:
        by_account[e.get("actor_email") or "—"].append(e)
        if _ip(e):
            by_ip[_ip(e)].append(e)

    rows = []
    for account, hits in by_account.items():
        if len(hits) < _SUSPICIOUS_ACCOUNT_FAILS:
            continue
        ok = last_ok.get(account)
        rows.append({
            "kind": "Account", "who": account, "failed": len(hits),
            "spread": f"{len({_ip(e) for e in hits if _ip(e)})} IP(s)",
            "first": _when(hits[-1]), "last": _when(hits[0]),
            "after": "yes" if ok and ok > str(hits[-1].get("created_at") or "") else "no",
        })
    for ip, hits in by_ip.items():
        if len(hits) < _SUSPICIOUS_IP_FAILS:
            continue
        rows.append({
            "kind": "IP address", "who": ip, "failed": len(hits),
            "spread": f"{len({e.get('actor_email') for e in hits})} account(s)",
            "first": _when(hits[-1]), "last": _when(hits[0]), "after": "—",
        })
    rows.sort(key=lambda r: -r["failed"])
    flagged_accounts = sum(1 for r in rows if r["kind"] == "Account")
    return {
        "summary": [
            _card("Flagged Accounts", flagged_accounts, f"{_SUSPICIOUS_ACCOUNT_FAILS}+ failed sign-ins in the period"),
            _card("Flagged IPs", len(rows) - flagged_accounts, f"{_SUSPICIOUS_IP_FAILS}+ failed sign-ins in the period"),
            _card("Failed Attempts", len(fails), _cap_note(events, total) or _FAILED_NOT_LOGGED),
            _card("Signed In Afterwards", sum(1 for r in rows if r["after"] == "yes"),
                  "flagged accounts with a later successful sign-in"),
        ],
        "charts": [_bar("Failed Sign-ins (flagged)", [(r["who"], r["failed"]) for r in rows[:8]])] if rows else [],
        "columns": [
            {"key": "kind", "header": "Flagged"}, {"key": "who", "header": "Account / IP"},
            {"key": "failed", "header": "Failed", "align": "right"}, {"key": "spread", "header": "Spread"},
            {"key": "first", "header": "First Failure"}, {"key": "last", "header": "Last Failure"},
            {"key": "after", "header": "Signed In After"},
        ],
        "rows": rows,
        "live": True,
    }


async def _h_security_audit(ctx: Ctx) -> dict:
    """The six Security & Audit reports.

    All six used to return the same event dump flagged ``live``. The three about
    sign-ins read the auth events in the log (``_h_sign_ins``); the role-split
    two say the log has no role; the rest read the whole log for the range.
    """
    key = ctx["report"].key

    if key in ("security.login_activity", "security.failed_login", "security.suspicious"):
        return await _h_sign_ins(ctx)

    if key in ("security.superadmin_actions", "security.principal_actions"):
        # These filtered on ``actor_role``. The activity log records *who* acted
        # (actor_email) but not the role they were acting in, so
        # the filter matched nothing and both reports returned an empty table
        # while still claiming to be live — reading as "no superadmin actions".
        who = "Super Admin" if key == "security.superadmin_actions" else "Principal"
        return _not_recorded(
            [f"{who} Actions", "Distinct Actions", "Actors"],
            "The activity log records who performed each action but not the role they held "
            "at the time, so actions cannot be split by role. See “Audit Trail Report” for "
            "every recorded action.",
        )

    # Only /api/tenancy/activity is read. This also tried
    # /api/tenancy/rbac/audit, which no service serves — the call always failed
    # and always fell through to here.
    events, total = await _activity(ctx)
    from collections import Counter

    if key == "security.permission_change":
        capped = _cap_note(events, total)
        events = [e for e in events if any(w in (e.get("action") or "").lower() for w in _PERMISSION_WORDS)]
        by_action = Counter((e.get("action") or "unknown") for e in events)
        return {
            "summary": [
                _card("Permission Changes", len(events),
                      capped and f"within the newest {_ACTIVITY_CAP:,} events; narrow the dates"),
                _card("Distinct Actions", len(by_action)),
                _card("Actors", len({e.get("actor_email") for e in events})),
            ],
            "charts": [_bar("Permission Actions", list(by_action.most_common(8)) or [("—", 0)])],
            "columns": _AUDIT_COLUMNS, "rows": _audit_rows(events), "live": True,
        }

    by_action = Counter((e.get("action") or "unknown") for e in events)
    return {
        "summary": [
            _card("Audit Events", total, _cap_note(events, total)),
            _card("Distinct Actions", len(by_action)),
            _card("Actors", len({e.get("actor_email") for e in events})),
            _card("Permission Changes", sum(v for k2, v in by_action.items()
                                            if any(w in k2.lower() for w in _PERMISSION_WORDS))),
        ],
        "charts": [_bar("Top Actions", list(by_action.most_common(8)) or [("—", 0)])],
        "columns": _AUDIT_COLUMNS, "rows": _audit_rows(events), "live": True,
    }


async def _h_user_activity(ctx: Ctx) -> dict:
    activity, total = await _activity(ctx)
    from collections import Counter
    by_action = Counter((e.get("action") or "unknown") for e in activity)
    summary = [
        _card("Activity Events", total, _cap_note(activity, total)),
        _card("Distinct Actions", len(by_action)),
        _card("Active Actors", len({e.get("actor_email") for e in activity})),
        _card("Top Action", by_action.most_common(1)[0][0] if by_action else "—"),
    ]
    charts = [_bar("Actions", list(by_action.most_common(8)) or [("—", 0)])]
    columns = [{"key": "actor", "header": "Actor"}, {"key": "action", "header": "Action"}, {"key": "when", "header": "When"}]
    rows = [{"actor": e.get("actor_email") or "—", "action": e.get("action", "—"), "when": _when(e)} for e in activity[:200]]
    return {"summary": summary, "charts": charts, "columns": columns, "rows": rows, "live": True}


# ---------------------------------------------------------------------------
# Representative (no-backend) generic handler
# ---------------------------------------------------------------------------
def _spread(total: float, n: int, seed: int, rising: bool = False) -> list[float]:
    """Deterministically spread a total across n buckets for a plausible trend."""
    if n <= 0:
        return []
    weights = [(seed >> (i * 3)) % 7 + 4 for i in range(n)]
    if rising:
        weights = sorted(weights)
    tot = sum(weights) or 1
    return [round(total * w / tot, 1) for w in weights]


_REPRESENTATIVE = {
    "attendance": [("Present", 0), ("Absent", 0), ("Late", 0), ("Attendance %", 0)],
    "library": [("Total Books", 0), ("Issued", 0), ("Overdue", 0), ("Fines", 0)],
    "transport": [("Routes", 0), ("Students on Transport", 0), ("Vehicles", 0), ("Fee Due", 0)],
    "hostel": [("Rooms", 0), ("Occupied", 0), ("Occupancy %", 0), ("Fee Due", 0)],
    "certificate": [("Issued", 0), ("Pending", 0), ("Verified", 0)],
    "support_tickets": [("Open", 0), ("In Progress", 0), ("Resolved", 0), ("Avg Resolution", 0)],
    "api_integration": [("API Calls", 0), ("Success Rate", 0), ("Failed", 0), ("Webhooks", 0)],
    "service_health": [("Services", 0), ("Uptime", 0), ("Errors", 0), ("Avg Latency", 0)],
    "comm_delivery": [("Sent", 0), ("Delivered", 0), ("Failed", 0), ("Delivery %", 0)],
    "school_health": [("Setup %", 0), ("Data Completeness", 0), ("Health Score", 0), ("At Risk", 0)],
}


async def _h_representative(ctx: Ctx) -> dict:
    """A report this engine does not build yet.

    It used to return "a deterministic, plausible summary": numbers seeded from
    the report key and the school's size, shown as the school's own (Principal
    BUG-240, and the Attendance reports before they were built). Invented
    figures are not shown; the report says it is not built yet."""
    rep: ReportDef = ctx["report"]
    templ = _REPRESENTATIVE.get(rep.category, [("Total", 0), ("Active", 0), ("Pending", 0)])
    return _placeholder([label for label, _ in templ][:4], "not built yet",
                        f"“{rep.title}” is not built yet, so it shows no figures rather than invented ones.")


# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------
# These four were representative: the same four tiles with numbers seeded by the
# report key, so a school with 8 products read "Items 2" and could export it.
# Stock and purchase orders are rows in the ERP's record store, and these are the
# sums the Product Stock and Purchase Orders screens do over the same rows.


async def _records(ctx: Ctx, module: str) -> list[dict] | None:
    """A module's rows, newest first, or None when the ERP did not answer. A movement
    of a deleted product is ``retired``: history, not stock, so no report counts it."""
    data = await _get(ctx["client"], f"{ctx['settings'].erp_service_url}/api/erp/records/{module}", ctx["token"])
    return [r for r in data if not (r.get("data") or {}).get("retired")] if isinstance(data, list) else None


def _inr(x: float) -> str:
    return f"₹{x:,.2f}".removesuffix(".00")


def _stock_rows(products: list[dict], stock_in: list[dict], stock_out: list[dict]) -> list[dict]:
    """Opening + IN - OUT per product, by name, as the portal's useInventory."""
    def totals(rows: list[dict]) -> dict[str, float]:
        out: dict[str, float] = {}
        for r in rows:
            name = str(r["data"].get("product") or "")
            out[name] = out.get(name, 0) + _money(r["data"].get("qty"))
        return out

    inn, issued = totals(stock_in), totals(stock_out)
    named = [p["data"] for p in products if p["data"].get("name")]
    opening: dict[str, float] = {}
    for d in named:
        opening[str(d["name"])] = opening.get(str(d["name"]), 0) + _money(d.get("opening"))
    rows = []
    for d in named:
        name = str(d["name"])
        available = opening[name] + inn.get(name, 0) - issued.get(name, 0)
        rows.append({
            "product": name, "category": d.get("category") or "—", "opening": _money(d.get("opening")),
            "stock_in": inn.get(name, 0), "stock_out": issued.get(name, 0), "available": available,
            # Fewer than none on the shelf is not worth less than nothing.
            "value": _money(max(available, 0) * _money(d.get("rate"))),
        })
    return rows


async def _h_inventory(ctx: Ctx) -> dict:
    """The four Inventory reports, from the record store."""
    key = ctx["report"].key
    labels = {"inventory.procurement": ["Purchase Orders", "Total Spend", "Tax Charged", "Awaiting Delivery"]}
    unread = _not_aggregated(
        labels.get(key, ["Items", "Low Stock", "Issued", "Value"]),
        "The inventory records could not be read just now, so this report has no figures. Try again.",
    )

    if key == "inventory.procurement":
        orders = await _records(ctx, "purchase-orders")
        if orders is None:
            return unread
        rows = [{
            "vendor": d.get("vendor") or "—", "item": d.get("item") or "—", "quantity": _money(d.get("quantity")),
            "subtotal": _money(d.get("subtotal")), "tax": _money(d.get("tax_amount")), "total": _money(d.get("total")),
            "status": d.get("status") or "—",
        } for d in (r["data"] for r in orders)]
        by_vendor: dict[str, float] = {}
        for r in rows:
            by_vendor[r["vendor"]] = by_vendor.get(r["vendor"], 0) + r["total"]
        return {
            "summary": [
                _card("Purchase Orders", len(rows)),
                _card("Total Spend", _inr(sum(r["total"] for r in rows)), "incl. tax"),
                _card("Tax Charged", _inr(sum(r["tax"] for r in rows))),
                # Ordered is what an order said before the sheet round 11 statuses (BUG-147).
                _card("Awaiting Delivery", sum(1 for r in rows if r["status"] in ("Ordered", "Approved", "Partially Received")),
                      "approved, not all received"),
            ],
            "charts": [_bar("Spend by Vendor", list(by_vendor.items()))] if rows else [],
            "columns": [
                {"key": "vendor", "header": "Vendor"}, {"key": "item", "header": "Item"},
                {"key": "quantity", "header": "Quantity", "align": "right"},
                {"key": "subtotal", "header": "Subtotal", "align": "right"},
                {"key": "tax", "header": "Tax", "align": "right"},
                {"key": "total", "header": "Total", "align": "right"},
                {"key": "status", "header": "Status"},
            ],
            "rows": rows,
            "live": True,
        }

    products = await _records(ctx, "inv-product")
    stock_in = await _records(ctx, "inv-stock-in")
    stock_out = await _records(ctx, "inv-stock-out")
    if products is None or stock_in is None or stock_out is None:
        return unread
    stock = _stock_rows(products, stock_in, stock_out)
    # A product records no reorder level, so "low" can only mean nothing is left.
    low = [r for r in stock if r["available"] <= 0]
    issued_total = sum(_money(r["data"].get("qty")) for r in stock_out)
    summary = [
        _card("Items", len(stock), "products"),
        _card("Low Stock", len(low), "none left on the shelf"),
        _card("Issued", issued_total, "units issued"),
        _card("Value", _inr(sum(r["value"] for r in stock)), "available x rate"),
    ]

    if key == "inventory.issued_items":
        rows = [{
            "date": str(d.get("date") or "—")[:10], "product": d.get("product") or "—", "category": d.get("category") or "—",
            "qty": _money(d.get("qty")), "mode": d.get("mode") or "—", "description": d.get("description") or "—",
        } for d in (r["data"] for r in stock_out)]
        by_product: dict[str, float] = {}
        for r in rows:
            by_product[r["product"]] = by_product.get(r["product"], 0) + r["qty"]
        return {
            "summary": summary,
            "charts": [_bar("Issued by Product", list(by_product.items()))] if rows else [],
            "columns": [
                {"key": "date", "header": "Date"}, {"key": "product", "header": "Product"},
                {"key": "category", "header": "Category"}, {"key": "qty", "header": "Quantity", "align": "right"},
                {"key": "mode", "header": "Mode"}, {"key": "description", "header": "Description"},
            ],
            "rows": rows,
            "live": True,
        }

    rows = low if key == "inventory.low_stock" else stock
    return {
        "summary": summary,
        "charts": [_bar("Available by Product", [(r["product"], r["available"]) for r in rows])] if rows else [],
        "columns": [
            {"key": "product", "header": "Product"}, {"key": "category", "header": "Category"},
            {"key": "opening", "header": "Opening", "align": "right"},
            {"key": "stock_in", "header": "Stock In", "align": "right"},
            {"key": "stock_out", "header": "Stock Out", "align": "right"},
            {"key": "available", "header": "Available", "align": "right"},
            {"key": "value", "header": "Value", "align": "right"},
        ],
        "rows": rows,
        "live": True,
    }


# ---------------------------------------------------------------------------
# Library
# ---------------------------------------------------------------------------
# These four were representative too: tiles seeded by the report key (a library
# with 13 copies and one ₹6 fine read "Fines ₹29,000"). They now read the same
# books and loans the Library screen does, from erp-service /api/erp/lib.


def _day(iso) -> date | None:
    try:
        return date.fromisoformat(str(iso)[:10]) if iso else None
    except ValueError:
        return None


async def _h_library(ctx: Ctx) -> dict:
    """The four Library reports, from the school's real books and loans."""
    key = ctx["report"].key
    base = f"{ctx['settings'].erp_service_url}/api/erp/lib"
    books = await _get(ctx["client"], f"{base}/books", ctx["token"])
    loans = await _get(ctx["client"], f"{base}/loans", ctx["token"])
    if not isinstance(books, list) or not isinstance(loans, list):
        return _not_aggregated(
            ["Total Books", "Issued", "Overdue", "Fines"],
            "The library's books and loans could not be read just now, so this report has no figures. Try again.",
        )
    today = date.today()
    active = [ln for ln in loans if ln.get("status") == "issued"]
    overdue = [ln for ln in active if (_day(ln.get("due_date")) or today) < today]
    fined = [ln for ln in loans if _money(ln.get("fine_amount")) > 0]
    summary = [
        _card("Total Books", sum(int(_money(b.get("total_copies"))) for b in books), f"copies of {len(books)} titles"),
        _card("Issued", len(active), "out on loan now"),
        _card("Overdue", len(overdue), "past their due date"),
        _card("Fines", _inr(sum(_money(ln.get("fine_amount")) for ln in loans)), "charged on returns"),
    ]
    months = _months(6)
    names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    def per_month(rows: list[dict], field: str, weight=lambda _r: 1) -> list[tuple[str, float]]:
        tally = {m: 0.0 for m in months}
        cutoff = today.replace(day=1)
        for _ in range(5):
            cutoff = (cutoff - timedelta(days=1)).replace(day=1)
        for r in rows:
            d = _day(r.get(field))
            if d and d >= cutoff and names[d.month - 1] in tally:
                tally[names[d.month - 1]] += weight(r)
        return list(tally.items())

    def loan_row(ln: dict) -> dict:
        return {
            "book": ln.get("book_title") or "—", "author": ln.get("author") or "—",
            "member": ln.get("student_name") or "—",
            "issued": str(ln.get("issued_at") or "—")[:10], "due": str(ln.get("due_date") or "—")[:10],
        }

    if key == "library.overdue":
        rows = [{**loan_row(ln), "days": (today - _day(ln["due_date"])).days} for ln in overdue]
        rows.sort(key=lambda r: -r["days"])
        return {
            "summary": summary,
            "charts": [_bar("Days Overdue", [(r["book"], r["days"]) for r in rows])] if rows else [],
            "columns": [
                {"key": "book", "header": "Book"}, {"key": "member", "header": "Member"},
                {"key": "issued", "header": "Issued"}, {"key": "due", "header": "Due"},
                {"key": "days", "header": "Days Overdue", "align": "right"},
            ],
            "rows": rows, "live": True,
        }
    if key == "library.fines":
        rows = [{**loan_row(ln), "returned": str(ln.get("returned_at") or "—")[:10],
                 "fine": _money(ln.get("fine_amount"))} for ln in fined]
        return {
            "summary": summary,
            "charts": [_bar("Fines by Month", per_month(fined, "returned_at", lambda r: _money(r.get("fine_amount"))))] if rows else [],
            "columns": [
                {"key": "book", "header": "Book"}, {"key": "member", "header": "Member"},
                {"key": "due", "header": "Due"}, {"key": "returned", "header": "Returned"},
                {"key": "fine", "header": "Fine (₹)", "align": "right"},
            ],
            "rows": rows, "live": True,
        }
    if key == "library.member_activity":
        members: dict[str, dict] = {}
        for ln in loans:
            m = members.setdefault(str(ln.get("student_id") or ln.get("student_name")), {
                "member": ln.get("student_name") or "—", "loans": 0, "out": 0, "overdue": 0, "fines": 0.0})
            m["loans"] += 1
            m["fines"] += _money(ln.get("fine_amount"))
        for ln in active:
            members[str(ln.get("student_id") or ln.get("student_name"))]["out"] += 1
        for ln in overdue:
            members[str(ln.get("student_id") or ln.get("student_name"))]["overdue"] += 1
        rows = sorted(members.values(), key=lambda r: (-r["loans"], r["member"]))
        return {
            "summary": summary,
            "charts": [_bar("Loans per Member", [(r["member"], r["loans"]) for r in rows[:12]])] if rows else [],
            "columns": [
                {"key": "member", "header": "Member"}, {"key": "loans", "header": "Loans", "align": "right"},
                {"key": "out", "header": "Out Now", "align": "right"},
                {"key": "overdue", "header": "Overdue", "align": "right"},
                {"key": "fines", "header": "Fines (₹)", "align": "right"},
            ],
            "rows": rows, "live": True,
        }
    # library.issued: what is out on loan now.
    rows = [{**loan_row(ln), "status": "Overdue" if ln in overdue else "Issued"} for ln in active]
    return {
        "summary": summary,
        "charts": [_bar("Books Issued per Month", per_month(loans, "issued_at"))] if loans else [],
        "columns": [
            {"key": "book", "header": "Book"}, {"key": "author", "header": "Author"},
            {"key": "member", "header": "Member"}, {"key": "issued", "header": "Issued"},
            {"key": "due", "header": "Due"}, {"key": "status", "header": "Status"},
        ],
        "rows": rows, "live": True,
    }


_HANDLERS = {
    "overview": _h_overview,
    "attendance": _h_attendance,
    "academic": _h_academic,
    "fees": _h_fees,
    "homework": _h_homework,
    "communication": _h_communication,
    "staff_hr": _h_staff,
    "admission": _h_admission,
    "inventory": _h_inventory,
    "library": _h_library,
    # No "custom": Custom Report is not built (catalog.py; Principal BUG-009),
    # so it says so instead of returning the Exam Result Summary as its own.
    "platform_overview": _h_platform_overview,
    "tenants": _h_tenants,
    "subscription_revenue": _h_subscription,
    "module_usage": _h_module_usage,
    "security_audit": _h_security_audit,
    "user_activity": _h_user_activity,
    # No "custom_platform" either, for the same reason: it ran the Platform
    # Overview handler, so Custom Reports was the Total Schools report under
    # another name, flagged live.
}


async def generate(
    client: httpx.AsyncClient,
    settings: AnalyticsSettings,
    *,
    report: ReportDef,
    token: str,
    school_id: str | None,
    filters: dict,
    generated_by: str,
) -> dict:
    """Produce the standard report contract for a resolved ReportDef."""
    counts = {"students": 0, "staff": 0, "classes": 0, "courses": 0}
    if report.scope == "school":
        counts = await enrollment_counts(client, settings, token)
    ctx: Ctx = {
        "client": client, "settings": settings, "token": token, "report": report,
        "filters": filters, "counts": counts, "school_id": school_id,
    }
    handler = _HANDLERS.get(report.category, _h_representative)
    body = await handler(ctx)
    cat = category(report.category)
    return {
        "reportKey": report.key,
        "title": report.title,
        "category": report.category,
        "categoryLabel": cat.label if cat else report.category,
        "scope": report.scope,
        "live": body.get("live", report.live),
        "summary": body["summary"],
        "charts": body["charts"],
        "columns": body["columns"],
        "rows": body["rows"],
        "filtersApplied": {k: v for k, v in filters.items() if v not in (None, "")},
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "generatedBy": generated_by,
    }


def to_csv(report: dict) -> str:
    """Render a generated report's table to CSV text (server-side export)."""
    cols = report.get("columns", [])
    rows = report.get("rows", [])
    headers = [c.get("header", c.get("key", "")) for c in cols]
    keys = [c.get("key") for c in cols]

    def esc(v: object) -> str:
        s = "" if v is None else str(v)
        return '"' + s.replace('"', '""') + '"'

    lines = [",".join(esc(h) for h in headers)]
    for r in rows:
        lines.append(",".join(esc(r.get(k, "")) for k in keys))
    return "\n".join(lines)
