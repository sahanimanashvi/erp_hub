"""NAAC / IQAC: the self-study report's figures, from the ERP where it has them, by hand where not.

For an academic year (July to June), each NAAC metric the ERP holds the data for is worked
out when read — programmes and courses, students admitted and on roll, the student-teacher
ratio, the pass percentage, courses with outcomes, infrastructure spending, the library,
scholarships, grievances, placement, progression to higher studies, alumni, IQAC meetings.
The rest (research, extension, feedback, gender equity…) are entered with notes and a link
to the evidence. The IQAC's meetings are logged here too.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college", tags=["college-naac"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

CRITERIA = {
    "1": "Curricular Aspects", "2": "Teaching-Learning and Evaluation", "3": "Research, Innovations and Extension",
    "4": "Infrastructure and Learning Resources", "5": "Student Support and Progression", "6": "Governance, Leadership and Management",
    "7": "Institutional Values and Best Practices",
}
# (code, title, kind, unit). "auto" ones are worked out from the ERP; "manual" ones are entered.
METRICS: list[tuple[str, str, str, str]] = [
    ("1.1.1", "Programmes offered", "auto", "programmes"),
    ("1.1.2", "Courses offered", "auto", "courses"),
    ("1.2.1", "Share of courses that are electives", "auto", "%"),
    ("1.3.1", "Courses with course outcomes defined", "auto", "%"),
    ("1.4.1", "Feedback collected from students, teachers, employers and alumni", "manual", "yes/no"),
    ("2.1.1", "Students admitted in the year", "auto", "students"),
    ("2.1.2", "Students on roll", "auto", "students"),
    ("2.2.1", "Teachers teaching the college's courses", "auto", "teachers"),
    ("2.2.2", "Students per teacher", "auto", "ratio"),
    ("2.6.1", "Pass percentage of results published in the year", "auto", "%"),
    ("2.7.1", "Student satisfaction survey score", "manual", "score"),
    ("3.1.1", "Research grants received", "manual", "₹ lakh"),
    ("3.3.1", "Research papers published", "manual", "papers"),
    ("3.4.1", "Extension and outreach activities", "manual", "activities"),
    ("3.5.1", "Collaborations and MoUs", "manual", "MoUs"),
    ("4.1.1", "Spent on infrastructure (completed capital works)", "auto", "₹"),
    ("4.2.1", "Library titles and volumes", "auto", "titles"),
    ("5.1.1", "Students given scholarships or concessions", "auto", "students"),
    ("5.1.5", "Student grievances received and settled", "auto", "grievances"),
    ("5.2.1", "Students placed", "auto", "students"),
    ("5.2.2", "Graduates progressing to higher education", "auto", "students"),
    ("5.4.1", "Alumni on record", "auto", "alumni"),
    ("6.2.1", "Areas of operation on e-governance", "manual", "areas"),
    ("6.3.1", "Teachers attending faculty development programmes", "manual", "teachers"),
    ("6.5.1", "IQAC meetings held", "auto", "meetings"),
    ("7.1.1", "Gender equity programmes", "manual", "programmes"),
    ("7.1.2", "Environment and green initiatives", "manual", "initiatives"),
]


def _window(year: str) -> tuple[dt.date, dt.date]:
    try:
        a, b = year.split("-")
        start = int(a)
        if len(b) not in (2, 4) or (start + 1) % (100 if len(b) == 2 else 10000) != int(b):
            raise ValueError
    except ValueError:
        raise ValidationError("An academic year looks like 2025-26") from None
    return dt.date(start, 7, 1), dt.date(start + 1, 6, 30)


def current_year() -> str:
    t = dt.date.today()
    s = t.year if t.month >= 7 else t.year - 1
    return f"{s}-{str(s + 1)[2:]}"


async def _scalar(db: AsyncSession, sql: str, p: dict | None = None) -> Any:
    return (await db.execute(text(sql), p or {})).scalar_one()


async def _auto(db: AsyncSession, start: dt.date, end: dt.date) -> dict[str, tuple[Any, str]]:
    """Each worked-out metric: its value and a line on where it came from."""
    w = {"f": start, "t": end}
    out: dict[str, tuple[Any, str]] = {}
    progs = await _scalar(db, "SELECT count(*) FROM college_programmes")
    out["1.1.1"] = (progs, "Programmes in College > Programmes & Branches")
    courses = await _scalar(db, "SELECT count(*) FROM college_courses WHERE active")
    electives = await _scalar(db, "SELECT count(*) FROM college_courses WHERE active AND kind = 'elective'")
    with_cos = await _scalar(db, "SELECT count(DISTINCT c.id) FROM college_courses c JOIN college_course_outcomes o ON o.course_id = c.id WHERE c.active")
    out["1.1.2"] = (courses, f"{electives} of them electives")
    out["1.2.1"] = (round(electives / courses * 100, 1) if courses else None, f"{electives} of {courses} courses")
    out["1.3.1"] = (round(with_cos / courses * 100, 1) if courses else None, f"{with_cos} of {courses} courses have outcomes")
    admitted = await _scalar(db,
        "SELECT count(*) FROM college_students cs JOIN college_batches b ON b.id = cs.batch_id "
        "WHERE COALESCE(cs.admitted_on, make_date(b.start_year, 7, 1)) BETWEEN :f AND :t", w)
    out["2.1.1"] = (admitted, "Students whose admission (or batch start) falls in the year")
    roll = await _scalar(db, "SELECT count(*) FROM college_students WHERE status = 'studying'")
    out["2.1.2"] = (roll, "Studying in a batch today")
    teachers = await _scalar(db, "SELECT count(DISTINCT staff_id) FROM college_course_teachers")
    out["2.2.1"] = (teachers, "Staff assigned to teach a course (Courses > Teachers)")
    out["2.2.2"] = (round(roll / teachers, 1) if teachers else None, f"{roll} student{'s' if roll != 1 else ''}, {teachers} teacher{'s' if teachers != 1 else ''}")
    tot, passed = (await db.execute(text(
        "SELECT count(*), count(*) FILTER (WHERE passed) FROM college_results WHERE published_at IS NOT NULL AND processed_at::date BETWEEN :f AND :t"), w)).one()
    out["2.6.1"] = (round(passed / tot * 100, 1) if tot else None, f"{passed} of {tot} course results passed")
    spent = await _scalar(db, "SELECT COALESCE(sum(COALESCE(actual_cost, est_cost)), 0) FROM capex_items WHERE status = 'completed' AND completed_on BETWEEN :f AND :t", w)
    out["4.1.1"] = (float(spent), "Capital works completed in the year (Finance > Capex)")
    titles, vols = (await db.execute(text("SELECT count(*), COALESCE(sum(total_copies), 0) FROM library_books"))).one()
    out["4.2.1"] = (titles, f"{int(vols)} volumes (Library)")
    sch = await _scalar(db,
        "SELECT count(DISTINCT sc.student_id) FROM student_concessions sc JOIN college_students cs ON cs.student_id = sc.student_id "
        "WHERE sc.status = 'approved' AND COALESCE(sc.approved_on, sc.created_at::date) BETWEEN :f AND :t", w)
    out["5.1.1"] = (sch, "Approved concessions and scholarships (Fees)")
    g_tot, g_done = (await db.execute(text(
        "SELECT count(*), count(*) FILTER (WHERE status IN ('resolved','rejected','closed')) FROM college_grievances WHERE created_at::date BETWEEN :f AND :t"), w)).one()
    out["5.1.5"] = (g_tot, f"{g_done} settled")
    placed = await _scalar(db,
        "SELECT count(DISTINCT a.student_id) FROM college_placement_apps a JOIN college_placement_drives d ON d.id = a.drive_id "
        "WHERE a.status = 'selected' AND COALESCE(d.drive_date, a.updated_at::date) BETWEEN :f AND :t", w)
    outgoing = await _scalar(db,
        "SELECT count(*) FROM college_students cs JOIN college_batches b ON b.id = cs.batch_id WHERE b.end_year = :y AND cs.status IN ('studying','graduated')",
        {"y": end.year})
    out["5.2.1"] = (placed, f"of {outgoing} in the batches finishing in {end.year}" if outgoing else "Selections in drives held in the year")
    higher = await _scalar(db,
        "SELECT count(*) FROM college_alumni a JOIN college_students cs ON cs.student_id = a.student_id JOIN college_batches b ON b.id = cs.batch_id "
        "WHERE a.occupation = 'higher_studies' AND b.end_year = :y", {"y": end.year})
    out["5.2.2"] = (higher, f"Alumni of the batches finishing in {end.year} now in higher studies")
    out["5.4.1"] = (await _scalar(db, "SELECT count(*) FROM college_students WHERE status = 'graduated'"), "Graduates of the college")
    out["6.5.1"] = (await _scalar(db, "SELECT count(*) FROM college_iqac_meetings WHERE held_on BETWEEN :f AND :t", w), "Meetings logged under IQAC Meetings")
    return out


@router.get("/naac")
async def naac(year: str | None = Query(default=None, max_length=9), _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    y = year or current_year()
    start, end = _window(y)
    auto = await _auto(db, start, end)
    entries = {r.metric_code: r for r in (await db.execute(text(
        "SELECT metric_code, value, notes, evidence_url, updated_at FROM college_naac_entries WHERE year = :y"), {"y": y})).all()}
    first = int(current_year()[:4])
    groups = []
    for key, name in CRITERIA.items():
        ms = []
        for code, title, kind, unit in METRICS:
            if code.split(".")[0] != key:
                continue
            if kind == "auto":
                v, src = auto.get(code, (None, ""))
                ms.append({"code": code, "title": title, "kind": kind, "unit": unit, "value": v, "source": src})
            else:
                e = entries.get(code)
                ms.append({"code": code, "title": title, "kind": kind, "unit": unit, "value": e.value if e else None, "notes": e.notes if e else None,
                           "evidence_url": e.evidence_url if e else None, "updated_on": e.updated_at.date().isoformat() if e else None})
        groups.append({"criterion": key, "title": name, "metrics": ms})
    filled = sum(1 for g in groups for m in g["metrics"] if m["value"] not in (None, ""))
    return {"year": y, "from": start.isoformat(), "to": end.isoformat(), "years": [f"{s}-{str(s + 1)[2:]}" for s in range(first, first - 5, -1)],
            "criteria": groups, "filled": filled, "total": len(METRICS)}


class EntryIn(BaseModel):
    metric_code: str
    year: str = Field(max_length=9)
    value: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=4000)
    evidence_url: str | None = Field(default=None, max_length=500)


@router.put("/naac/entries")
async def save_entry(body: EntryIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    m = next((x for x in METRICS if x[0] == body.metric_code), None)
    if m is None:
        raise NotFoundError("Unknown metric")
    if m[2] != "manual":
        raise ValidationError("This figure is worked out from the ERP's own records")
    _window(body.year)
    url = (body.evidence_url or "").strip() or None
    if url and not url.startswith(("http://", "https://")):
        raise ValidationError("The evidence link should start with https://")
    sid = active_school_id(principal)
    await db.execute(text(
        "INSERT INTO college_naac_entries (school_id, metric_code, year, value, notes, evidence_url, updated_by) VALUES (:s, :c, :y, :v, :n, :e, :u) "
        "ON CONFLICT (school_id, metric_code, year) DO UPDATE SET value = EXCLUDED.value, notes = EXCLUDED.notes, evidence_url = EXCLUDED.evidence_url, "
        "updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "c": body.metric_code, "y": body.year, "v": (body.value or "").strip() or None, "n": (body.notes or "").strip() or None, "e": url, "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.naac_entry", entity_type="college_naac_entry",
                       summary=f"NAAC {body.metric_code} for {body.year}: {(body.value or '').strip() or 'cleared'}")
    return {"metric_code": body.metric_code, "year": body.year, "value": (body.value or "").strip() or None}


# --------------------------------------------------------------------------- IQAC meetings

class MeetingIn(BaseModel):
    held_on: dt.date
    title: str = Field(min_length=3, max_length=200)
    agenda: str | None = Field(default=None, max_length=8000)
    minutes: str | None = Field(default=None, max_length=20000)
    actions: str | None = Field(default=None, max_length=8000)
    attendees: int | None = Field(default=None, ge=0, le=500)


def _meeting(r: Any) -> dict:
    return {"id": r.id, "held_on": r.held_on.isoformat(), "title": r.title, "agenda": r.agenda, "minutes": r.minutes, "actions": r.actions, "attendees": r.attendees}


_MEETING = "SELECT id::text AS id, held_on, title, agenda, minutes, actions, attendees FROM college_iqac_meetings "


@router.get("/iqac/meetings")
async def meetings(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    return [_meeting(r) for r in (await db.execute(text(_MEETING + "ORDER BY held_on DESC"))).all()]


def _clean(body: MeetingIn) -> dict:
    return {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump().items()}


@router.post("/iqac/meetings", status_code=status.HTTP_201_CREATED)
async def add_meeting(body: MeetingIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.held_on > dt.date.today() + dt.timedelta(days=365):
        raise ValidationError("That date is too far ahead")
    sid = active_school_id(principal)
    mid = (await db.execute(text(
        "INSERT INTO college_iqac_meetings (school_id, held_on, title, agenda, minutes, actions, attendees, created_by) "
        "VALUES (:s, :held_on, :title, :agenda, :minutes, :actions, :attendees, :u) RETURNING id::text"),
        {"s": sid, "u": principal.user_id, **_clean(body)})).scalar_one()
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.iqac_meeting", entity_type="college_iqac_meeting",
                       entity_id=mid, summary=f"IQAC meeting on {body.held_on}: {body.title.strip()}")
    return _meeting((await db.execute(text(_MEETING + "WHERE id = CAST(:i AS uuid)"), {"i": mid})).one())


@router.put("/iqac/meetings/{meeting_id}")
async def edit_meeting(meeting_id: str, body: MeetingIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    res = await db.execute(text(
        "UPDATE college_iqac_meetings SET held_on = :held_on, title = :title, agenda = :agenda, minutes = :minutes, actions = :actions, attendees = :attendees, "
        "updated_at = now() WHERE id = CAST(:i AS uuid)"), {"i": meeting_id, **_clean(body)})
    if not res.rowcount:
        raise NotFoundError("Meeting not found")
    return _meeting((await db.execute(text(_MEETING + "WHERE id = CAST(:i AS uuid)"), {"i": meeting_id})).one())


@router.delete("/iqac/meetings/{meeting_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meeting(meeting_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    row = (await db.execute(text("DELETE FROM college_iqac_meetings WHERE id = CAST(:i AS uuid) RETURNING held_on, title"), {"i": meeting_id})).first()
    if row is None:
        raise NotFoundError("Meeting not found")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.iqac_meeting_removed",
                       entity_type="college_iqac_meeting", entity_id=meeting_id, summary=f"IQAC meeting of {row.held_on} ({row.title}) removed")
