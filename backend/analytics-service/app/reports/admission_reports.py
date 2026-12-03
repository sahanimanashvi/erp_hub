"""The seven Admission reports, from the school's admission applications.

All seven showed one screen: an "enquiry funnel" computed from the number of
students on roll (enquiries = students x 0.35 + 20), so "Confirmed
Admissions 10" beside "Seats Filled 8" described two different inventions
(Principal BUG-226, BUG-227, BUG-232). erp-service now keeps every
enquiry and application with its stage, source, class applied for, documents
and fee status (``/api/erp/admissions``); each report answers its own question
from those rows, and seats come from the sections' capacity and the students
on roll.

Filters (BUG-230): ``date_from`` / ``date_to`` (when the enquiry came in),
``class_id`` (the class applied for), ``source``, ``status`` (the stage).
"""

from __future__ import annotations

import asyncio
from collections import Counter, defaultdict

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

STAGES = ["enquiry", "application", "interview", "offer", "enrolled"]
STAGE_LABEL = {"enquiry": "Enquiry", "application": "Application", "interview": "Interview", "offer": "Offer", "enrolled": "Enrolled"}
RANK = {s: i for i, s in enumerate(STAGES)}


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


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict) -> dict:
    erp = s.erp_service_url
    apps, classes, sections, students = await asyncio.gather(
        _all(client, f"{erp}/api/erp/admissions", token),
        _all(client, f"{erp}/api/erp/classes", token),
        _all(client, f"{erp}/api/erp/sections", token),
        _all(client, f"{erp}/api/erp/students", token),
    )
    class_name = {str(c.get("id")): c.get("name") or "" for c in classes}
    if filters.get("class_id"):
        want = class_name.get(str(filters["class_id"]), "").strip().lower()
        apps = [a for a in apps if (a.get("class_applied") or "").strip().lower() == want]
    if filters.get("source"):
        apps = [a for a in apps if (a.get("source") or "").strip().lower() == str(filters["source"]).strip().lower()]
    if filters.get("status"):
        apps = [a for a in apps if a.get("stage") == filters["status"]]
    if filters.get("date_from"):
        apps = [a for a in apps if str(a.get("created_at") or "")[:10] >= filters["date_from"]]
    if filters.get("date_to"):
        apps = [a for a in apps if str(a.get("created_at") or "")[:10] <= filters["date_to"]]
    return {"apps": apps, "classes": classes, "sections": sections, "students": students, "class_name": class_name}


def _cols(*spec: tuple[str, str, bool]) -> list[dict]:
    return [{"key": k, "header": h, **({"align": "right"} if right else {})} for k, h, right in spec]


def _reached(apps: list[dict], stage: str) -> int:
    return sum(1 for a in apps if RANK.get(a.get("stage"), 0) >= RANK[stage])


def _pct(n: int, d: int) -> str:
    return f"{round(100 * n / d, 1) if d else 0}%"


def _app_rows(apps: list[dict]) -> list[dict]:
    return [{"no": a.get("application_no") or "", "name": a.get("applicant_name") or "—", "class": a.get("class_applied") or "—",
             "source": a.get("source") or "", "stage": STAGE_LABEL.get(a.get("stage"), a.get("stage") or ""),
             "docs": a.get("doc_status") or "", "fee": a.get("fee_status") or "", "date": str(a.get("created_at") or "")[:10]}
            for a in sorted(apps, key=lambda x: str(x.get("created_at") or ""), reverse=True)]


_APP_COLS = _cols(("no", "Application No", False), ("name", "Applicant", False), ("class", "Class", False), ("source", "Source", False),
                  ("stage", "Stage", False), ("docs", "Documents", False), ("fee", "Fee", False), ("date", "Received", False))


def enquiry_summary(d: dict) -> dict:
    a = d["apps"]
    n = len(a)
    funnel = [(STAGE_LABEL[s], _reached(a, s)) for s in STAGES]
    return {
        "summary": [{"label": "Enquiries", "value": n, "note": None},
                    {"label": "Applications", "value": _reached(a, "application"), "note": None},
                    {"label": "Offers", "value": _reached(a, "offer"), "note": None},
                    {"label": "Enrolled", "value": _reached(a, "enrolled"), "note": "through admissions"},
                    {"label": "Conversion", "value": _pct(_reached(a, "enrolled"), n), "note": "enquiry to enrolled"}],
        "charts": [{"type": "bar", "title": "Admission funnel", "points": [{"label": k, "value": v} for k, v in funnel]}],
        "columns": _cols(("stage", "Stage reached", False), ("count", "Applicants", True), ("share", "Of enquiries", True)),
        "rows": [{"stage": k, "count": v, "share": _pct(v, n)} for k, v in funnel],
        "live": True,
    }


def source_wise(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0])
    for a in d["apps"]:
        e = by[a.get("source") or "Unknown"]
        e[0] += 1
        e[1] += 1 if a.get("stage") == "enrolled" else 0
    rows = sorted([{"source": k, "enquiries": v[0], "enrolled": v[1], "conversion": _pct(v[1], v[0])} for k, v in by.items()],
                  key=lambda r: -r["enquiries"])
    return {
        "summary": [{"label": "Sources", "value": len(rows), "note": None},
                    {"label": "Top source", "value": rows[0]["source"] if rows else "—", "note": None},
                    {"label": "Enquiries", "value": len(d["apps"]), "note": None}],
        "charts": [{"type": "donut", "title": "Enquiries by source", "segments": [{"label": r["source"], "value": r["enquiries"]} for r in rows]}],
        "columns": _cols(("source", "Source", False), ("enquiries", "Enquiries", True), ("enrolled", "Enrolled", True), ("conversion", "Conversion", True)),
        "rows": rows, "live": True,
    }


def application_status(d: dict) -> dict:
    c = Counter(a.get("stage") for a in d["apps"])
    return {
        "summary": [{"label": STAGE_LABEL[s], "value": c.get(s, 0), "note": "now at this stage"} for s in STAGES],
        "charts": [{"type": "bar", "title": "Applications by stage", "points": [{"label": STAGE_LABEL[s], "value": c.get(s, 0)} for s in STAGES]}],
        "columns": _APP_COLS, "rows": _app_rows(d["apps"]), "live": True,
    }


def seat_status(d: dict) -> dict:
    """Per class: seats (its sections' capacity), on roll, open, and applicants
    still in the pipeline. Seats filled is the students on roll, the same count
    every other screen uses (BUG-227)."""
    cap: dict[str, int] = defaultdict(int)
    sec_class = {}
    for s in d["sections"]:
        cid = str(s.get("class_id"))
        cap[cid] += int(s.get("capacity") or 0)
        sec_class[str(s.get("id"))] = cid
    roll: Counter = Counter(sec_class.get(str(st.get("section_id") or "")) for st in d["students"] if st.get("status") != "inactive")
    pending: Counter = Counter((a.get("class_applied") or "").strip().lower() for a in d["apps"] if a.get("stage") not in ("enrolled",))
    rows = []
    for c in d["classes"]:
        cid = str(c.get("id"))
        if cid not in cap:
            continue
        on = roll.get(cid, 0)
        rows.append({"class": c.get("name") or "—", "seats": cap[cid], "filled": on, "open": max(0, cap[cid] - on),
                     "pipeline": pending.get((c.get("name") or "").strip().lower(), 0)})
    total_cap, total_on = sum(r["seats"] for r in rows), sum(r["filled"] for r in rows)
    return {
        "summary": [{"label": "Seats", "value": total_cap, "note": "sections' capacity"},
                    {"label": "Seats filled", "value": total_on, "note": "students on roll"},
                    {"label": "Seats open", "value": max(0, total_cap - total_on), "note": None},
                    {"label": "In the pipeline", "value": sum(r["pipeline"] for r in rows), "note": "not yet enrolled"}],
        "charts": [{"type": "bar", "title": "Open seats by class", "points": [{"label": r["class"], "value": r["open"]} for r in rows]}],
        "columns": _cols(("class", "Class", False), ("seats", "Seats", True), ("filled", "Filled", True), ("open", "Open", True), ("pipeline", "Applicants waiting", True)),
        "rows": rows, "live": True,
    }


def conversion(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0])
    for a in d["apps"]:
        e = by[a.get("class_applied") or "—"]
        e[0] += 1
        e[1] += 1 if a.get("stage") == "enrolled" else 0
    rows = sorted([{"class": k, "enquiries": v[0], "enrolled": v[1], "conversion": _pct(v[1], v[0])} for k, v in by.items()],
                  key=lambda r: r["class"])
    n, e = len(d["apps"]), _reached(d["apps"], "enrolled")
    return {
        "summary": [{"label": "Enquiries", "value": n, "note": None}, {"label": "Enrolled", "value": e, "note": None},
                    {"label": "Conversion", "value": _pct(e, n), "note": None}],
        "charts": [{"type": "bar", "title": "Enrolled by class applied", "points": [{"label": r["class"], "value": r["enrolled"]} for r in rows]}],
        "columns": _cols(("class", "Class applied", False), ("enquiries", "Enquiries", True), ("enrolled", "Enrolled", True), ("conversion", "Conversion", True)),
        "rows": rows, "live": True,
    }


def pending_documents(d: dict) -> dict:
    pend = [a for a in d["apps"] if int(a.get("missing_docs") or 0) > 0 or (a.get("doc_status") or "") not in ("complete", "verified")]
    return {
        "summary": [{"label": "Waiting on documents", "value": len(pend), "note": None},
                    {"label": "Documents missing", "value": sum(int(a.get("missing_docs") or 0) for a in pend), "note": None}],
        "charts": [], "columns": _APP_COLS, "rows": _app_rows(pend), "live": True,
    }


def fee_collection(d: dict) -> dict:
    c = Counter((a.get("fee_status") or "unknown") for a in d["apps"])
    return {
        "summary": [{"label": k.title(), "value": v, "note": "applicants"} for k, v in c.most_common()],
        "charts": [{"type": "donut", "title": "Admission fee status", "segments": [{"label": k.title(), "value": v} for k, v in c.most_common()]}],
        "columns": _APP_COLS, "rows": _app_rows(d["apps"]), "live": True,
    }


BUILDERS = {
    "admission.enquiry_summary": enquiry_summary,
    "admission.source_wise": source_wise,
    "admission.application_status": application_status,
    "admission.seat_status": seat_status,
    "admission.conversion": conversion,
    "admission.pending_documents": pending_documents,
    "admission.fee_collection": fee_collection,
}
