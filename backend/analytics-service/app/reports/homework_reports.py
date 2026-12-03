"""The six Homework reports, from the homework the school sets in the ERP.

They counted LMS course assignments ("Courses Counted 2 · first 10"), showed
one table under every title, and four said they did not read submissions
(Principal BUG-272, BUG-274, BUG-275). erp-service keeps each task with its
section, subject, teacher, dates and its submitted / late / reviewed counts
(``/api/erp/homework``), read here with the caller's own token, so a teacher's
report covers their own sections. Each report answers its own question.

Filters: ``academic_year``, ``class_id``, ``section_id``, ``subject_id``,
``teacher_id``, ``status`` (active, due soon, overdue, completed),
``date_from`` / ``date_to`` (the day it was set), ``student_id`` (Student
Homework History).
"""

from __future__ import annotations

import asyncio
from collections import defaultdict

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

STATUS_LABEL = {"active": "Active", "due_soon": "Due soon", "overdue": "Overdue", "completed": "Completed"}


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


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict, *, student: bool = False) -> dict:
    erp = s.erp_service_url
    params = {k: v for k, v in {"academic_year_id": filters.get("academic_year"), "section_id": filters.get("section_id"),
                                 "publish_status": "published"}.items() if v}
    tasks, classes, sections, subjects, staff = await asyncio.gather(
        _all(client, f"{erp}/api/erp/homework", token, params),
        _all(client, f"{erp}/api/erp/classes", token),
        _all(client, f"{erp}/api/erp/sections", token),
        _all(client, f"{erp}/api/erp/subjects", token),
        _all(client, f"{erp}/api/erp/staff", token),
    )
    sec = {str(x.get("id")): x for x in sections}
    cls = {str(x.get("id")): x for x in classes}
    subject_name = {str(x.get("id")): x.get("name") or x.get("title") or "—" for x in subjects}
    if filters.get("subject_id"):
        # A subject is set up per class, so "Maths" is many rows: the filter means
        # the subject by name, in every class.
        want = str(subject_name.get(str(filters["subject_id"]), "")).strip().lower()
        tasks = [t for t in tasks if str(subject_name.get(str(t.get("subject_id")), "")).strip().lower() == want] if want else []
    if filters.get("class_id"):
        tasks = [t for t in tasks if str((sec.get(str(t.get("section_id"))) or {}).get("class_id")) == str(filters["class_id"])]
    if filters.get("teacher_id"):
        tasks = [t for t in tasks if str(t.get("teacher_id")) == str(filters["teacher_id"])]
    if filters.get("status"):
        tasks = [t for t in tasks if t.get("status") == filters["status"]]
    if filters.get("date_from"):
        tasks = [t for t in tasks if str(t.get("assigned_date") or "")[:10] >= filters["date_from"]]
    if filters.get("date_to"):
        tasks = [t for t in tasks if str(t.get("assigned_date") or "")[:10] <= filters["date_to"]]
    history: list[dict] = []
    if student and filters.get("student_id"):
        got = await _get(client, f"{erp}/api/erp/homework/by-student/{filters['student_id']}", token)
        history = got if isinstance(got, list) else (got or {}).get("items", []) if isinstance(got, dict) else []

    def section_label(sid) -> str:
        se = sec.get(str(sid)) or {}
        c = cls.get(str(se.get("class_id"))) or {}
        return f"{c.get('name') or ''} {se.get('name') or ''}".strip() or "—"

    teacher_name = {str(x.get("id")): f"{x.get('first_name') or ''} {x.get('last_name') or ''}".replace(" None", "").strip() or "—" for x in staff}
    return {"tasks": tasks, "section": section_label, "subject": lambda i: subject_name.get(str(i), "—"),
            "teacher": lambda i: teacher_name.get(str(i), "—"), "history": history, "student": filters.get("student_id")}


def _cols(*spec: tuple[str, str, bool]) -> list[dict]:
    return [{"key": k, "header": h, **({"align": "right"} if right else {})} for k, h, right in spec]


def _pct(n: int, d: int) -> str:
    return f"{round(100 * n / d, 1) if d else 0}%"


def _n(t: dict, k: str) -> int:
    try:
        return int(t.get(k) or 0)
    except (TypeError, ValueError):
        return 0


def _pending(t: dict) -> int:
    return max(0, _n(t, "total_students") - _n(t, "submissions_count"))


def assigned(d: dict) -> dict:
    ts = d["tasks"]
    by: dict[str, int] = defaultdict(int)
    for t in ts:
        by[d["section"](t.get("section_id"))] += 1
    rows = [{"title": t.get("title") or "—", "section": d["section"](t.get("section_id")), "subject": d["subject"](t.get("subject_id")),
             "teacher": d["teacher"](t.get("teacher_id")), "assigned": str(t.get("assigned_date") or "")[:10],
             "due": str(t.get("due_date") or "")[:10] or "—", "status": STATUS_LABEL.get(t.get("status"), t.get("status") or "")}
            for t in sorted(ts, key=lambda x: str(x.get("assigned_date") or ""), reverse=True)]
    return {
        "summary": [{"label": "Homework set", "value": len(ts), "note": None},
                    {"label": "Sections", "value": len(by), "note": None},
                    {"label": "Overdue", "value": sum(1 for t in ts if t.get("status") == "overdue"), "note": None},
                    {"label": "Due soon", "value": sum(1 for t in ts if t.get("status") == "due_soon"), "note": None}],
        "charts": [{"type": "bar", "title": "Homework set by section", "points": [{"label": k, "value": v} for k, v in sorted(by.items())]}] if by else [],
        "columns": _cols(("title", "Homework", False), ("section", "Class", False), ("subject", "Subject", False), ("teacher", "Teacher", False),
                         ("assigned", "Set on", False), ("due", "Due", False), ("status", "Status", False)),
        "rows": rows, "live": True,
    }


def submission(d: dict) -> dict:
    ts = d["tasks"]
    total = sum(_n(t, "total_students") for t in ts)
    sub = sum(_n(t, "submissions_count") for t in ts)
    late = sum(_n(t, "late_count") for t in ts)
    rows = [{"title": t.get("title") or "—", "section": d["section"](t.get("section_id")), "students": _n(t, "total_students"),
             "submitted": _n(t, "submissions_count"), "pending": _pending(t), "late": _n(t, "late_count"),
             "rate": _pct(_n(t, "submissions_count"), _n(t, "total_students"))} for t in ts]
    return {
        "summary": [{"label": "Submitted", "value": sub, "note": f"of {total} expected"},
                    {"label": "Pending", "value": max(0, total - sub), "note": None},
                    {"label": "Late", "value": late, "note": None},
                    {"label": "Submission rate", "value": _pct(sub, total), "note": None}],
        "charts": [{"type": "donut", "title": "Submissions", "segments": [{"label": "Submitted", "value": sub}, {"label": "Pending", "value": max(0, total - sub)}],
                    "colors": ["#16a34a", "#e11d48"]}] if total else [],
        "columns": _cols(("title", "Homework", False), ("section", "Class", False), ("students", "Students", True), ("submitted", "Submitted", True),
                         ("pending", "Pending", True), ("late", "Late", True), ("rate", "Rate", True)),
        "rows": rows, "live": True,
    }


def class_pending(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0, ""])
    for t in d["tasks"]:
        if t.get("status") == "completed" or not _pending(t):
            continue
        e = by[d["section"](t.get("section_id"))]
        e[0] += 1
        e[1] += _pending(t)
        due = str(t.get("due_date") or "")[:10]
        if due and (not e[2] or due < e[2]):
            e[2] = due
    rows = sorted([{"section": k, "tasks": v[0], "pending": v[1], "oldest": v[2] or "—"} for k, v in by.items()], key=lambda r: -r["pending"])
    return {
        "summary": [{"label": "Pending submissions", "value": sum(r["pending"] for r in rows), "note": None},
                    {"label": "Classes affected", "value": len(rows), "note": None},
                    {"label": "Oldest due", "value": min((r["oldest"] for r in rows if r["oldest"] != "—"), default="—"), "note": None}],
        "charts": [{"type": "bar", "title": "Pending by class", "points": [{"label": r["section"], "value": r["pending"]} for r in rows[:12]]}] if rows else [],
        "columns": _cols(("section", "Class", False), ("tasks", "Open homework", True), ("pending", "Pending submissions", True), ("oldest", "Oldest due", False)),
        "rows": rows, "live": True,
    }


def subject_wise(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0, 0])
    for t in d["tasks"]:
        e = by[d["subject"](t.get("subject_id"))]
        e[0] += 1
        e[1] += _n(t, "submissions_count")
        e[2] += _n(t, "total_students")
    rows = sorted([{"subject": k, "tasks": v[0], "submitted": v[1], "rate": _pct(v[1], v[2])} for k, v in by.items()], key=lambda r: -r["tasks"])
    return {
        "summary": [{"label": "Subjects", "value": len(rows), "note": None},
                    {"label": "Busiest subject", "value": rows[0]["subject"] if rows else "—", "note": None},
                    {"label": "Homework set", "value": len(d["tasks"]), "note": None}],
        "charts": [{"type": "donut", "title": "Homework by subject", "segments": [{"label": r["subject"], "value": r["tasks"]} for r in rows[:8]]}] if rows else [],
        "columns": _cols(("subject", "Subject", False), ("tasks", "Homework set", True), ("submitted", "Submissions", True), ("rate", "Submission rate", True)),
        "rows": rows, "live": True,
    }


def student_history(d: dict) -> dict:
    if not d["student"]:
        # One student's history: it says to pick one rather than inventing a class average.
        return {"summary": [{"label": "Student", "value": "—", "note": "choose one in the Student filter"}], "charts": [],
                "columns": _cols(("title", "Homework", False)), "rows": [], "live": True}
    # /homework/by-student: each task with this child's hand-in (submitted_at, is_late, grade).
    h = d["history"]

    def state(x: dict) -> str:
        if x.get("submitted_at"):
            return "Submitted late" if x.get("is_late") else "Submitted"
        return STATUS_LABEL.get(x.get("status"), "Not submitted")

    rows = [{"title": x.get("title") or "—", "subject": x.get("subject") or "—",
             "assigned": str(x.get("assigned_date") or "")[:10], "due": str(x.get("due_date") or "")[:10] or "—",
             "state": state(x), "grade": x.get("grade") or "—"} for x in h]
    done = sum(1 for x in h if x.get("submitted_at"))
    late = sum(1 for x in h if x.get("submitted_at") and x.get("is_late"))
    return {
        "summary": [{"label": "Homework", "value": len(h), "note": None}, {"label": "Submitted", "value": done, "note": None},
                    {"label": "Late", "value": late, "note": None}, {"label": "Not submitted", "value": max(0, len(h) - done), "note": None}],
        "charts": [],
        "columns": _cols(("title", "Homework", False), ("subject", "Subject", False), ("assigned", "Set on", False), ("due", "Due", False),
                         ("state", "Status", False), ("grade", "Grade", False)),
        "rows": rows, "live": True,
    }


def teacher_activity(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0, 0])
    for t in d["tasks"]:
        e = by[d["teacher"](t.get("teacher_id"))]
        e[0] += 1
        e[1] += _n(t, "submissions_count")
        e[2] += _n(t, "reviewed_count")
    rows = sorted([{"teacher": k, "tasks": v[0], "submissions": v[1], "reviewed": v[2], "rate": _pct(v[2], v[1])} for k, v in by.items()],
                  key=lambda r: -r["tasks"])
    return {
        "summary": [{"label": "Teachers setting homework", "value": len(rows), "note": None},
                    {"label": "Submissions reviewed", "value": sum(r["reviewed"] for r in rows), "note": f"of {sum(r['submissions'] for r in rows)}"},
                    {"label": "Homework set", "value": len(d["tasks"]), "note": None}],
        "charts": [{"type": "bar", "title": "Homework set by teacher", "points": [{"label": r["teacher"], "value": r["tasks"]} for r in rows[:12]]}] if rows else [],
        "columns": _cols(("teacher", "Teacher", False), ("tasks", "Homework set", True), ("submissions", "Submissions", True),
                         ("reviewed", "Reviewed", True), ("rate", "Reviewed %", True)),
        "rows": rows, "live": True,
    }


BUILDERS = {
    "homework.assigned": assigned,
    "homework.submission": submission,
    "homework.class_pending": class_pending,
    "homework.subject_wise": subject_wise,
    "homework.student_history": student_history,
    "homework.teacher_activity": teacher_activity,
}
