"""AISHE readiness: what a college could put on its All India Survey on Higher Education return.

Like U-DISE+ for schools (udise.py), this does not produce a submission: the official Data
Capture Format changes each year and is filed on the AISHE portal. It reports, block by
block, whether the ERP holds the data — available, partial (the figures would under-report)
or missing — and works out every aggregate it can, ready to be transcribed: enrolment by
programme, year of study and gender, by social category and minority, foreign students,
final-year results (appeared, passed, passed with 60% or more), teaching and non-teaching
staff, and the infrastructure and fee figures the ERP keeps. The institution's AISHE
identification is kept here (school_settings "college_aishe").
"""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.college_naac import _window, current_year

router = APIRouter(prefix="/api/erp/college/aishe", tags=["college-aishe"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

PROFILE_FIELDS = ("aishe_code", "institution_type", "management", "affiliating_university", "established_year", "address", "district", "state", "pin")
REQUIRED = ("aishe_code", "management", "affiliating_university", "established_year", "state")
CATEGORIES = ("General", "EWS", "OBC", "SC", "ST")
OTHER_MINORITY = {"christian", "sikh", "buddhist", "jain", "parsi", "zoroastrian"}


def _gender(v: Any) -> str:
    g = (str(v or "")).strip().lower()
    return "male" if g in ("male", "m", "boy") else "female" if g in ("female", "f", "girl") else "other" if g in ("other", "transgender", "t") else "unspecified"


def _category(v: Any) -> str | None:
    c = str(v or "").strip().upper().replace("GENERAL", "GEN")
    return {"GEN": "General", "GN": "General", "OPEN": "General", "EWS": "EWS", "OBC": "OBC", "SC": "SC", "ST": "ST"}.get(c)


async def aishe_profile(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_aishe' LIMIT 1"))).scalar_one_or_none()
    return {k: (v or {}).get(k) if isinstance(v, dict) else None for k in PROFILE_FIELDS}


class ProfileIn(BaseModel):
    aishe_code: str | None = Field(default=None, max_length=20)
    institution_type: str | None = Field(default=None, max_length=60)
    management: str | None = Field(default=None, max_length=60)
    affiliating_university: str | None = Field(default=None, max_length=200)
    established_year: int | None = Field(default=None, ge=1800, le=2100)
    address: str | None = Field(default=None, max_length=300)
    district: str | None = Field(default=None, max_length=80)
    state: str | None = Field(default=None, max_length=80)
    pin: str | None = Field(default=None, pattern=r"^(\d{6})?$")


@router.put("/profile")
async def save_profile(body: ProfileIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    d = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump().items()}
    sid = active_school_id(principal)
    await db.execute(text(
        "INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (:s, 'college_aishe', CAST(:v AS jsonb), :u) "
        "ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "v": json.dumps(d), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.aishe_profile", entity_type="school_settings",
                       summary=f"AISHE identification saved{(' (' + d['aishe_code'] + ')') if d.get('aishe_code') else ''}")
    return d


@router.get("")
async def readiness(year: str | None = Query(default=None, max_length=9), _: Principal = Depends(_view),
                    db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    y = year or current_year()
    start, end = _window(y)
    profile = await aishe_profile(db)

    # Students on roll, with what their record says about them.
    st = (await db.execute(text(
        "SELECT cs.student_id::text AS sid, s.gender, s.profile->>'category' AS pcat, s.profile->>'religion' AS religion, s.profile->>'nationality' AS nationality, "
        "(SELECT e.category FROM student_enrollments e WHERE e.student_id = cs.student_id ORDER BY e.created_at DESC LIMIT 1) AS ecat, "
        "p.name AS programme, p.level, b.current_semester FROM college_students cs JOIN students s ON s.id = cs.student_id "
        "JOIN college_batches b ON b.id = cs.batch_id JOIN college_programmes p ON p.id = b.programme_id WHERE cs.status = 'studying'"))).all()
    enrol: dict[tuple, dict] = {}
    cats: dict[str, dict] = {}
    minority = {"Muslim": {"male": 0, "female": 0, "other": 0, "unspecified": 0}, "Other minority": {"male": 0, "female": 0, "other": 0, "unspecified": 0}}
    foreign: dict[str, int] = {}
    no_gender = no_cat = no_religion = no_nat = 0
    for r in st:
        g = _gender(r.gender)
        no_gender += g == "unspecified"
        yr = (int(r.current_semester or 1) + 1) // 2
        row = enrol.setdefault((r.programme, r.level, yr), {"programme": r.programme, "level": r.level, "year_of_study": yr, "male": 0, "female": 0, "other": 0, "unspecified": 0})
        row[g] += 1
        cat = _category(r.ecat) or _category(r.pcat)
        if cat is None:
            no_cat += 1
        else:
            cats.setdefault(cat, {"male": 0, "female": 0, "other": 0, "unspecified": 0})[g] += 1
        rel = (r.religion or "").strip().lower()
        if not rel:
            no_religion += 1
        elif rel in ("muslim", "islam"):
            minority["Muslim"][g] += 1
        elif rel in OTHER_MINORITY:
            minority["Other minority"][g] += 1
        nat = (r.nationality or "").strip()
        if not nat:
            no_nat += 1
        elif nat.lower() not in ("indian", "india"):
            foreign[nat] = foreign.get(nat, 0) + 1
    total = len(st)
    enrolment = [{**v, "total": v["male"] + v["female"] + v["other"] + v["unspecified"]} for v in sorted(enrol.values(), key=lambda x: (x["programme"], x["year_of_study"]))]

    # Final-year results: students of batches in their last year whose results came out in the year.
    res = (await db.execute(text(
        "SELECT r.student_id::text AS sid, s.gender, p.name AS programme, bool_and(res.passed) AS all_passed, avg(res.percent) AS pct "
        "FROM college_registrations r JOIN college_results res ON res.registration_id = r.id JOIN college_batches b ON b.id = r.batch_id "
        "JOIN college_programmes p ON p.id = b.programme_id JOIN students s ON s.id = r.student_id "
        "WHERE res.published_at IS NOT NULL AND res.processed_at::date BETWEEN :f AND :t AND r.semester_no >= p.total_semesters - 1 "
        "GROUP BY r.student_id, s.gender, p.name"), {"f": start, "t": end})).all()
    results: dict[str, dict] = {}
    for r in res:
        x = results.setdefault(r.programme, {"programme": r.programme, "appeared": 0, "passed": 0, "passed_60": 0, "female_appeared": 0, "female_passed": 0})
        x["appeared"] += 1
        x["female_appeared"] += _gender(r.gender) == "female"
        if r.all_passed:
            x["passed"] += 1
            x["female_passed"] += _gender(r.gender) == "female"
            x["passed_60"] += float(r.pct or 0) >= 60

    # Staff: teaching (assigned to a course) and the rest.
    staff = (await db.execute(text(
        "SELECT s.id::text AS id, s.designation, s.profile->>'gender' AS gender, EXISTS (SELECT 1 FROM college_course_teachers t WHERE t.staff_id = s.id) AS teaches "
        "FROM staff s WHERE s.status = 'active'"))).all()
    teaching: dict[str, dict] = {}
    non_teaching = {"male": 0, "female": 0, "other": 0, "unspecified": 0}
    staff_no_gender = 0
    for r in staff:
        g = _gender(r.gender)
        staff_no_gender += g == "unspecified"
        if r.teaches:
            teaching.setdefault(r.designation or "Teacher", {"designation": r.designation or "Teacher", "male": 0, "female": 0, "other": 0, "unspecified": 0})[g] += 1
        else:
            non_teaching[g] += 1

    rooms = (await db.execute(text("SELECT count(*) FROM hostel_rooms"))).scalar_one()
    titles, vols = (await db.execute(text("SELECT count(*), COALESCE(sum(total_copies), 0) FROM library_books"))).one()
    fees = (await db.execute(text(
        "SELECT COALESCE(sum(amount), 0), COALESCE(sum(amount_paid), 0) FROM invoices WHERE status <> 'cancelled' AND issued_on BETWEEN :f AND :t "
        "AND student_id IN (SELECT student_id FROM college_students)"), {"f": start, "t": end})).one()
    capex = (await db.execute(text("SELECT COALESCE(sum(COALESCE(actual_cost, est_cost)), 0) FROM capex_items WHERE status = 'completed' AND completed_on BETWEEN :f AND :t"),
                              {"f": start, "t": end})).scalar_one()

    missing_profile = [k for k in REQUIRED if not profile.get(k)]

    def part(n_missing: int, of: int, what: str, ok: str) -> tuple[str, str]:
        if of == 0:
            return "missing", "No students are studying in a batch."
        return ("partial", f"{n_missing} of {of} students have no {what} recorded, so the figures under-report.") if n_missing else ("available", ok)

    blocks = [
        ("institution", "Institution identification (AISHE code, management, affiliating university)",
         ("available", "Filled in below.") if not missing_profile else ("partial" if len(missing_profile) < len(REQUIRED) else "missing",
                                                                         "Still to fill in: " + ", ".join(k.replace("_", " ") for k in missing_profile) + ".")),
        ("enrolment", "Enrolment by programme, year of study and gender", part(no_gender, total, "gender", f"{total} students on roll.")),
        ("category", "Enrolment by social category (General, EWS, OBC, SC, ST)", part(no_cat, total, "social category", "Every student has a category.")),
        ("minority", "Muslim and other minority students", part(no_religion, total, "religion", "Every student has a religion recorded.")),
        ("pwd", "Students with disability (PwD)", ("missing", "Disability is not captured on the student record.")),
        ("foreign", "Foreign students by country", part(no_nat, total, "nationality", f"{sum(foreign.values())} foreign students.")),
        ("results", "Final-year examination results", ("available", f"{sum(x['appeared'] for x in results.values())} final-year students with results in {y}.")
         if results else ("missing", f"No final-year results were published in {y}.")),
        ("teaching_staff", "Teaching staff by designation and gender",
         ("missing", "No staff are assigned to teach a course yet.") if not teaching else
         ("partial", f"{staff_no_gender} staff have no gender recorded; qualification and appointment type are not captured.") if staff_no_gender else
         ("partial", "Qualification and appointment type are not captured.")),
        ("non_teaching_staff", "Non-teaching staff", ("partial", "Headcount only: staff group (A/B/C/D) is not captured.")),
        ("infrastructure", "Infrastructure (hostels, library, buildings)", ("partial", f"{rooms} hostel rooms and {int(vols)} library volumes are held; buildings and labs are not.")),
        ("finance", "Income and expenditure", ("partial", "Fees billed and collected and completed capital works are held; salaries and grants are not filed from here.")),
    ]
    out_blocks = [{"key": k, "label": label, "status": s, "note": note} for k, label, (s, note) in blocks]
    return {
        "year": y, "from": start.isoformat(), "to": end.isoformat(), "profile": profile, "missing_profile": missing_profile,
        "blocks": out_blocks, "blocks_available": sum(1 for b in out_blocks if b["status"] == "available"), "blocks_total": len(out_blocks),
        "students_on_roll": total, "enrolment": enrolment,
        "category": [{"category": c, **cats.get(c, {"male": 0, "female": 0, "other": 0, "unspecified": 0})} for c in CATEGORIES],
        "minority": [{"group": k, **v} for k, v in minority.items()],
        "foreign": [{"country": k, "students": v} for k, v in sorted(foreign.items())],
        "results": sorted(results.values(), key=lambda x: x["programme"]),
        "teaching_staff": sorted(teaching.values(), key=lambda x: x["designation"]), "non_teaching_staff": non_teaching,
        "infrastructure": {"hostel_rooms": rooms, "library_titles": titles, "library_volumes": int(vols)},
        "finance": {"fees_billed": float(fees[0]), "fees_collected": float(fees[1]), "capital_works": float(capex)},
        "disclaimer": "Readiness view only, not an AISHE submission. File on the AISHE portal against the current year's Data Capture Format, checking every figure.",
    }
