"""The seven Attendance reports, from the attendance the school has marked.

They were "representative": numbers seeded from the report key and the
school's size, shown as a school's own attendance (the tile said REP, the
figures said nothing of the kind). erp-service holds every marked record
(``/api/erp/attendance/range``: person, date, status, section), read here with
the caller's own token, so a teacher's report covers their own sections.

Filters honoured: ``date_from`` / ``date_to`` (default the last 30 days),
``class_id``, ``section_id``. Present counts late as attended, as the rest of
the portal does; the defaulter line is below 75%.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import date, timedelta

import httpx

from app.aggregator import _get
from app.reports import staff_roster
from app.settings import AnalyticsSettings

DEFAULTER_PCT = 75.0
MAX_DAYS = 366


def _day(v, default: date) -> date:
    try:
        return date.fromisoformat(str(v)[:10]) if v else default
    except ValueError:
        return default


async def _all(client, url: str, token: str, params: dict | None = None) -> list[dict]:
    out: list[dict] = []
    offset = 0
    while len(out) < 5000:
        page = (await _get(client, url, token, {**(params or {}), "limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else (page or [])
        out.extend(items)
        if len(items) < 100:
            break
        offset += 100
    return out


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict, *, staff: bool) -> dict:
    today = date.today()
    end = _day(filters.get("date_to"), today)
    start = _day(filters.get("date_from"), end - timedelta(days=29))
    if start > end:
        start, end = end, start
    start = max(start, end - timedelta(days=MAX_DAYS))
    erp = s.erp_service_url
    rec, classes, sections, people = await asyncio.gather(
        _get(client, f"{erp}/api/erp/attendance/range", token,
             {"start": start.isoformat(), "end": end.isoformat(), "person_type": "staff" if staff else "student"}),
        _all(client, f"{erp}/api/erp/classes", token),
        _all(client, f"{erp}/api/erp/sections", token),
        _all(client, f"{erp}/api/erp/{'staff' if staff else 'students'}", token),
    )
    class_name = {str(c.get("id")): c.get("name") or "" for c in classes}
    section_label = {str(x.get("id")): f"{class_name.get(str(x.get('class_id')), '')} {x.get('name') or ''}".strip() for x in sections}
    section_class = {str(x.get("id")): str(x.get("class_id")) for x in sections}
    def full_name(p: dict) -> str:
        last = p.get("last_name")
        last = "" if last in (None, "None", "none") else last
        return f"{p.get('first_name') or ''} {last or ''}".strip() or "—"

    if staff:
        # Staff have an employee number in one form and a department, not a
        # class or section (Principal BUG-234); and the roster filters narrow
        # whose attendance is shown (BUG-235).
        numbers = staff_roster.employee_numbers(people)
        names = {str(p.get("id")): (full_name(p), numbers.get(str(p.get("id"))) or "", "",
                                    staff_roster.department(p) or "Not set")
                 for p in people}
        keep = {str(p.get("id")) for p in staff_roster.filter_roster(people, filters)}
    else:
        names = {str(p.get("id")): (full_name(p), p.get("admission_no") or "", str(p.get("section_id") or ""), "")
                 for p in people}
        keep = None
    rows = [r for r in (rec or []) if isinstance(r, dict)]
    if keep is not None and any(filters.get(k) for k in ("designation", "department", "status")):
        rows = [r for r in rows if str(r.get("person_id")) in keep]
    if filters.get("section_id"):
        rows = [r for r in rows if str(r.get("section_id") or "") == str(filters["section_id"])]
    elif filters.get("class_id"):
        rows = [r for r in rows if section_class.get(str(r.get("section_id") or "")) == str(filters["class_id"])]
    return {"rows": rows, "names": names, "section_label": section_label, "start": start, "end": end}


def _tally(rows: list[dict]) -> dict:
    t = {"present": 0, "absent": 0, "late": 0}
    for r in rows:
        if r.get("status") in t:
            t[r["status"]] += 1
    total = sum(t.values())
    t["total"] = total
    t["pct"] = round(100.0 * (t["present"] + t["late"]) / total, 1) if total else None
    return t


def _pct(v) -> str:
    return "—" if v is None else f"{v}%"


def _period(d: dict) -> str:
    return f"{d['start']:%d %b %Y} – {d['end']:%d %b %Y}"


def _cards(d: dict, extra: list[tuple[str, object]]) -> list[dict]:
    t = _tally(d["rows"])
    return [{"label": "Attendance", "value": _pct(t["pct"]), "note": _period(d)},
            {"label": "Records", "value": t["total"], "note": None},
            *({"label": k, "value": v, "note": None} for k, v in extra)]


def daily(d: dict) -> dict:
    by: dict[str, list] = defaultdict(list)
    for r in d["rows"]:
        by[str(r.get("date"))[:10]].append(r)
    rows = [{"date": k, **{x: _tally(v)[x] for x in ("present", "absent", "late", "total")}, "pct": _pct(_tally(v)["pct"])}
            for k, v in sorted(by.items())]
    return _out(d, rows, [("Days marked", len(rows))],
                [("date", "Date"), ("present", "Present"), ("absent", "Absent"), ("late", "Late"), ("total", "Marked"), ("pct", "Attendance %")],
                "Attendance by day", [(r["date"][5:], _tally(by[r["date"]])["pct"] or 0) for r in rows])


def monthly(d: dict) -> dict:
    by: dict[str, list] = defaultdict(list)
    for r in d["rows"]:
        by[str(r.get("date"))[:7]].append(r)
    rows = [{"month": k, **{x: _tally(v)[x] for x in ("present", "absent", "late", "total")}, "pct": _pct(_tally(v)["pct"])}
            for k, v in sorted(by.items())]
    return _out(d, rows, [("Months", len(rows))],
                [("month", "Month"), ("present", "Present"), ("absent", "Absent"), ("late", "Late"), ("total", "Marked"), ("pct", "Attendance %")],
                "Attendance by month", [(r["month"], _tally(by[r["month"]])["pct"] or 0) for r in rows])


def class_wise(d: dict) -> dict:
    by: dict[str, list] = defaultdict(list)
    for r in d["rows"]:
        by[d["section_label"].get(str(r.get("section_id") or ""), "No section")].append(r)
    rows = [{"section": k, **{x: _tally(v)[x] for x in ("present", "absent", "late", "total")}, "pct_n": _tally(v)["pct"] or 0, "pct": _pct(_tally(v)["pct"])}
            for k, v in by.items()]
    rows.sort(key=lambda r: -r["pct_n"])
    for r in rows:
        r.pop("pct_n")
    return _out(d, rows, [("Sections", len(rows))],
                [("section", "Class / Section"), ("present", "Present"), ("absent", "Absent"), ("late", "Late"), ("total", "Marked"), ("pct", "Attendance %")],
                "Attendance by section", [(r["section"], float(str(r["pct"]).rstrip("%")) if r["pct"] != "—" else 0) for r in rows])


def _per_person(d: dict) -> list[dict]:
    by: dict[str, list] = defaultdict(list)
    for r in d["rows"]:
        by[str(r.get("person_id"))].append(r)
    out = []
    for pid, v in by.items():
        name, no, sec, dept = d["names"].get(pid, ("Former member", "", "", ""))
        t = _tally(v)
        out.append({"name": name, "no": no, "department": dept,
                    "section": d["section_label"].get(sec or str(v[0].get("section_id") or ""), ""),
                    "present": t["present"], "absent": t["absent"], "late": t["late"], "total": t["total"], "pct_n": t["pct"] or 0.0,
                    "pct": _pct(t["pct"])})
    return out


_PERSON_COLS = [("name", "Name"), ("no", "No."), ("section", "Class / Section"), ("present", "Present"), ("absent", "Absent"),
                ("late", "Late"), ("total", "Days marked"), ("pct", "Attendance %")]


_STAFF_COLS = [("name", "Name"), ("no", "Employee No"), ("department", "Department"), ("present", "Present"), ("absent", "Absent"),
               ("late", "Late"), ("total", "Days marked"), ("pct", "Attendance %")]


def student_history(d: dict, *, staff: bool = False) -> dict:
    rows = sorted(_per_person(d), key=lambda r: r["name"])
    if staff:
        for r in rows:
            r.pop("section", None)
        return _out(d, _strip(rows), [("Staff", len(rows))], _STAFF_COLS, "", [])
    for r in rows:
        r.pop("department", None)
    return _out(d, _strip(rows), [("Students", len(rows))], _PERSON_COLS, "", [])


def defaulters(d: dict) -> dict:
    allp = _per_person(d)
    rows = sorted([r for r in allp if r["pct_n"] < DEFAULTER_PCT], key=lambda r: r["pct_n"])
    return _out(d, _strip(rows), [("Below 75%", len(rows)), ("Students", len(allp))], _PERSON_COLS, "", [])


def late_coming(d: dict) -> dict:
    rows = sorted([r for r in _per_person(d) if r["late"] > 0], key=lambda r: -r["late"])
    return _out(d, _strip(rows), [("Late at least once", len(rows)), ("Late marks", sum(r["late"] for r in rows))], _PERSON_COLS, "",
                [(r["name"][:12], r["late"]) for r in rows[:10]])


def _strip(rows: list[dict]) -> list[dict]:
    for r in rows:
        r.pop("pct_n", None)
        if not r.get("department"):
            r.pop("department", None)
    return rows


def _out(d: dict, rows: list[dict], extra: list[tuple[str, object]], cols: list[tuple[str, str]], chart: str, points: list) -> dict:
    return {
        "summary": _cards(d, extra),
        "charts": [{"type": "bar", "title": chart, "points": [{"label": str(a), "value": b} for a, b in points]}] if chart else [],
        "columns": [{"key": k, "header": h, **({"align": "right"} if k not in ("date", "month", "section", "name", "no", "department") else {})} for k, h in cols],
        "rows": rows,
        "live": True,
    }


def build(key: str, d: dict) -> dict:
    return {
        "attendance.daily": daily,
        "attendance.monthly": monthly,
        "attendance.class_wise": class_wise,
        "attendance.student_history": student_history,
        "attendance.defaulter": defaulters,
        "attendance.late_coming": late_coming,
        "attendance.staff": lambda x: student_history(x, staff=True),
    }[key](d)
