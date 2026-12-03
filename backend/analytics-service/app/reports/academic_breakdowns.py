"""Class, Subject and Student Performance, from the school's formal exams.

These three reports used to say "this report does not join it yet" and export
a CSV holding only that sentence (Principal BUG-197, BUG-202, BUG-207,
BUG-208). The marks a school enters under Result Management live in
erp-service: an exam carries its class / section and session, and its results
carry every student's mark per paper. That is enough for all three, read with
the caller's own token, so a principal sees exactly the results they could open
themselves.

Filters honoured (BUG-209): ``academic_year`` (session id), ``class_id``,
``section_id`` and ``exam`` (exam id). An exam with no marks entered adds
nothing; an absent paper is not a zero.
"""

from __future__ import annotations

import asyncio

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

EXAM_CAP = 60  # exams read per report; a school's year is well under this
PASS_MARK_PCT = 33.0


def _f(x) -> float | None:
    try:
        return None if x is None else float(x)
    except (TypeError, ValueError):
        return None


async def _all(client, url: str, token: str, params: dict) -> list[dict]:
    out: list[dict] = []
    offset = 0
    while len(out) < 1000:
        page = (await _get(client, url, token, {**params, "limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else (page or [])
        out.extend(items)
        if len(items) < 100:
            break
        offset += 100
    return out


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict) -> dict:
    """Exams in scope, their results, and class / section names."""
    erp = s.erp_service_url
    params: dict = {}
    if filters.get("academic_year"):
        params["academic_year_id"] = filters["academic_year"]
    exams, classes, sections = await asyncio.gather(
        _all(client, f"{erp}/api/erp/exams", token, params),
        _all(client, f"{erp}/api/erp/classes", token, {}),
        _all(client, f"{erp}/api/erp/sections", token, {}),
    )
    class_name = {str(c.get("id")): c.get("name") or "" for c in classes}
    section_of = {str(x.get("id")): x for x in sections}

    def class_of(ex: dict) -> str:
        if ex.get("class_id"):
            return str(ex["class_id"])
        sec = section_of.get(str(ex.get("section_id") or ""))
        return str(sec.get("class_id")) if sec else ""

    picked = []
    for ex in exams:
        if filters.get("exam") and str(ex.get("id")) != str(filters["exam"]):
            continue
        if filters.get("class_id") and class_of(ex) != str(filters["class_id"]):
            continue
        if filters.get("section_id") and ex.get("section_id") and str(ex["section_id"]) != str(filters["section_id"]):
            continue
        # An exam with no papers has nothing to mark. Its marks_status is not
        # trusted to say the same: it is only recomputed when marks are saved on
        # the marks screen, so marks that reached an exam any other way (an
        # import, a copy from last term) left it "scheduled", and every student
        # was skipped: the cards read blank ("—") where Class 3's marks averaged
        # 49.4% (Principal BUG-208). A student with nothing marked has no
        # percentage and is left out below anyway.
        if ex.get("paper_count") == 0:
            continue
        picked.append(ex)
    picked = picked[:EXAM_CAP]

    async def results(ex: dict) -> list[dict]:
        rows = (await _get(client, f"{erp}/api/erp/exams/{ex['id']}/results", token)) or []
        return rows if isinstance(rows, list) else []

    per_exam = await asyncio.gather(*(results(ex) for ex in picked))
    # A class-wide exam's results carry no section, so a section filter is the
    # section's own roll.
    section_students = None
    if filters.get("section_id"):
        roll = await _all(client, f"{erp}/api/erp/students", token, {"section_id": filters["section_id"]})
        section_students = {str(x.get("id")) for x in roll}
    return {"exams": picked, "results": per_exam, "class_name": class_name, "section_of": section_of,
            "class_of": class_of, "section_students": section_students}


def _in_section(data: dict, r: dict) -> bool:
    keep = data.get("section_students")
    return keep is None or str(r.get("student_id")) in keep


def _pct_of(r: dict) -> float | None:
    return _f(r.get("percentage"))


def class_performance(data: dict, filters: dict) -> dict:
    by: dict[str, dict] = {}
    for ex, rows in zip(data["exams"], data["results"]):
        cid = data["class_of"](ex)
        name = data["class_name"].get(cid) or "Unassigned"
        for r in rows:
            if not _in_section(data, r):
                continue
            p = _pct_of(r)
            if p is None:
                continue
            e = by.setdefault(name, {"pcts": [], "passed": 0, "best": (None, -1.0), "students": set()})
            e["pcts"].append(p)
            e["students"].add(r.get("student_id"))
            e["passed"] += 1 if r.get("passed") or r.get("result") == "pass" else 0
            if p > e["best"][1]:
                e["best"] = (r.get("student_name"), p)
    rows = [
        {"class": k, "students": len(v["students"]), "results": len(v["pcts"]),
         "average": round(sum(v["pcts"]) / len(v["pcts"]), 1),
         "pass_rate": round(100.0 * v["passed"] / len(v["pcts"]), 1),
         "topper": f"{v['best'][0] or '—'} ({v['best'][1]:g}%)"}
        for k, v in by.items()
    ]
    rows.sort(key=lambda x: -x["average"])
    all_p = [p for v in by.values() for p in v["pcts"]]
    return {
        "summary": [
            {"label": "Classes", "value": len(rows), "note": None},
            {"label": "Best Class", "value": f"{rows[0]['class']} ({rows[0]['average']}%)" if rows else "—", "note": None},
            {"label": "Class Average", "value": f"{round(sum(all_p) / len(all_p), 1)}%" if all_p else "—", "note": None},
        ],
        # On a 0-100 scale with the figure on each bar: one class was one bar
        # filling the card, a blue block with no number (Principal BUG-031).
        "charts": [{"type": "bar", "title": "Average by class", "unit": "pct", "max": 100,
                    "points": [{"label": r["class"], "value": r["average"]} for r in rows]}],
        "columns": [
            {"key": "class", "header": "Class"}, {"key": "students", "header": "Students", "align": "right"},
            {"key": "results", "header": "Results", "align": "right"}, {"key": "average", "header": "Average %", "align": "right"},
            {"key": "pass_rate", "header": "Pass %", "align": "right"}, {"key": "topper", "header": "Topper"},
        ],
        "rows": rows,
        "live": True,
    }


def subject_performance(data: dict, filters: dict) -> dict:
    by: dict[str, dict] = {}
    for rows in data["results"]:
        for r in rows:
            if not _in_section(data, r):
                continue
            for sub in r.get("subjects") or []:
                if sub.get("is_absent") or sub.get("marks_obtained") is None:
                    continue
                mx = _f(sub.get("max_marks")) or 0
                if mx <= 0:
                    continue
                p = 100.0 * float(sub["marks_obtained"]) / mx
                e = by.setdefault(sub.get("subject") or "—", {"pcts": [], "passed": 0})
                e["pcts"].append(p)
                e["passed"] += 1 if float(sub["marks_obtained"]) >= (_f(sub.get("pass_marks")) or 0) else 0
    rows = [
        {"subject": k, "results": len(v["pcts"]), "average": round(sum(v["pcts"]) / len(v["pcts"]), 1),
         "highest": round(max(v["pcts"]), 1), "lowest": round(min(v["pcts"]), 1),
         "pass_rate": round(100.0 * v["passed"] / len(v["pcts"]), 1)}
        for k, v in by.items()
    ]
    rows.sort(key=lambda x: -x["average"])
    return {
        "summary": [
            {"label": "Subjects", "value": len(rows), "note": None},
            {"label": "Best Subject", "value": f"{rows[0]['subject']} ({rows[0]['average']}%)" if rows else "—", "note": None},
            {"label": "Weakest Subject", "value": f"{rows[-1]['subject']} ({rows[-1]['average']}%)" if rows else "—", "note": None},
        ],
        "charts": [{"type": "bar", "title": "Average by subject", "unit": "pct", "max": 100,
                    "points": [{"label": r["subject"], "value": r["average"]} for r in rows]}],
        "columns": [
            {"key": "subject", "header": "Subject"}, {"key": "results", "header": "Results", "align": "right"},
            {"key": "average", "header": "Average %", "align": "right"}, {"key": "highest", "header": "Highest %", "align": "right"},
            {"key": "lowest", "header": "Lowest %", "align": "right"}, {"key": "pass_rate", "header": "Pass %", "align": "right"},
        ],
        "rows": rows,
        "live": True,
    }


def student_performance(data: dict, filters: dict) -> dict:
    by: dict[str, dict] = {}
    for ex, rows in zip(data["exams"], data["results"]):
        cname = data["class_name"].get(data["class_of"](ex)) or ""
        for r in rows:
            if not _in_section(data, r):
                continue
            p = _pct_of(r)
            if p is None:
                continue
            e = by.setdefault(str(r.get("student_id")), {"name": r.get("student_name") or "—", "class": cname,
                                                          "adm": r.get("admission_no") or "", "pcts": [], "best": -1.0})
            e["pcts"].append(p)
            e["best"] = max(e["best"], p)
    rows = [
        {"student": v["name"], "admission_no": v["adm"], "class": v["class"], "exams": len(v["pcts"]),
         "average": round(sum(v["pcts"]) / len(v["pcts"]), 1), "best": round(v["best"], 1)}
        for v in by.values()
    ]
    rows.sort(key=lambda x: -x["average"])
    all_p = [r["average"] for r in rows]
    return {
        "summary": [
            {"label": "Students Graded", "value": len(rows), "note": None},
            {"label": "Top Score", "value": f"{rows[0]['average']}% ({rows[0]['student']})" if rows else "—", "note": None},
            {"label": "Student Average", "value": f"{round(sum(all_p) / len(all_p), 1)}%" if all_p else "—", "note": None},
        ],
        "charts": [{"type": "bar", "title": "Top students", "unit": "pct", "max": 100,
                    "points": [{"label": r["student"], "value": r["average"]} for r in rows[:10]]}],
        "columns": [
            {"key": "student", "header": "Student"}, {"key": "admission_no", "header": "Adm No"},
            {"key": "class", "header": "Class"}, {"key": "exams", "header": "Exams", "align": "right"},
            {"key": "average", "header": "Average %", "align": "right"}, {"key": "best", "header": "Best %", "align": "right"},
        ],
        "rows": rows,
        "live": True,
    }


BUILDERS = {
    "academic.class_performance": class_performance,
    "academic.subject_performance": subject_performance,
    "academic.student_performance": student_performance,
}
