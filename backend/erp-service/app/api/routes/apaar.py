"""APAAR IDs: who has one, who does not, and what is needed to generate the rest.

APAAR (Automated Permanent Academic Account Registry, "One Nation One Student ID") is a
12-digit ID generated on the UDISE+ portal for school students and through the institution
for college students, with a parent's consent. The ID lives on the student record
(profile.apaar, as the admission form writes it); this module reports coverage by class
or batch, flags IDs that cannot be right (not 12 digits, or the same ID on two students),
records consent, takes IDs in bulk from the file the portal returns, and lists the
students still without one with the details the portal asks for to generate it.
Aadhaar numbers are never returned whole: only their last four digits.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(prefix="/api/erp/apaar", tags=["apaar"])

_view = require(Permission.STUDENT_READ)
_edit = require(Permission.ERP_MANAGE)

_ID = re.compile(r"^\d{12}$")

# A student's class or batch, whichever the institution uses.
_SQL = (
    "SELECT s.id::text AS id, s.first_name, s.last_name, s.admission_no, s.gender, s.date_of_birth, s.status, "
    "s.profile->>'apaar' AS apaar, s.profile->>'apaarConsentOn' AS consent_on, s.profile->>'aadhaar' AS aadhaar, s.profile->>'pen' AS pen, "
    "s.profile->>'fatherName' AS father, s.profile->>'motherName' AS mother, s.profile->>'category' AS category, "
    "COALESCE(b.name, c.name || COALESCE(' ' || sec.name, '')) AS grp, COALESCE(b.id::text, c.id::text) AS grp_id "
    "FROM students s LEFT JOIN college_students cs ON cs.student_id = s.id AND cs.status = 'studying' LEFT JOIN college_batches b ON b.id = cs.batch_id "
    "LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN classes c ON c.id = sec.class_id "
    "WHERE COALESCE(s.status, 'active') NOT IN ('left','alumni','graduated','transferred','inactive') ")


def _clean(v: str | None) -> str:
    return re.sub(r"[\s-]", "", v or "")


def _row(r: Any, dupes: set[str]) -> dict:
    a = _clean(r.apaar)
    state = "missing" if not a else "invalid" if not _ID.match(a) else "duplicate" if a in dupes else "ok"
    aad = _clean(r.aadhaar)
    return {"id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no, "group": r.grp, "group_id": r.grp_id,
            "gender": r.gender, "date_of_birth": r.date_of_birth.isoformat() if r.date_of_birth else None, "apaar": a or None, "state": state,
            "consent_on": r.consent_on or None, "pen": r.pen or None, "aadhaar_last4": aad[-4:] if len(aad) >= 4 else None,
            "father": r.father or None, "mother": r.mother or None, "category": r.category or None}


async def _all(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(text(_SQL + "ORDER BY grp NULLS LAST, s.first_name"))).all()
    seen: dict[str, int] = {}
    for r in rows:
        a = _clean(r.apaar)
        if _ID.match(a):
            seen[a] = seen.get(a, 0) + 1
    dupes = {k for k, n in seen.items() if n > 1}
    return [_row(r, dupes) for r in rows]


@router.get("")
async def coverage(group_id: str | None = None, state: str | None = None, _: Principal = Depends(_view),
                   db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """APAAR coverage by class (or batch), and the students, filtered by group and by state."""
    rows = await _all(db)
    groups: dict[str, dict] = {}
    for r in rows:
        g = groups.setdefault(r["group_id"] or "", {"group_id": r["group_id"], "group": r["group"] or "No class", "students": 0, "ok": 0, "missing": 0, "problem": 0, "consent": 0})
        g["students"] += 1
        g["ok" if r["state"] == "ok" else "missing" if r["state"] == "missing" else "problem"] += 1
        g["consent"] += bool(r["consent_on"])
    shown = [r for r in rows if (not group_id or r["group_id"] == group_id) and (not state or r["state"] == state or (state == "problem" and r["state"] in ("invalid", "duplicate")))]
    n = len(rows)
    return {"summary": {"students": n, "ok": sum(r["state"] == "ok" for r in rows), "missing": sum(r["state"] == "missing" for r in rows),
                        "problem": sum(r["state"] in ("invalid", "duplicate") for r in rows), "consent": sum(bool(r["consent_on"]) for r in rows),
                        "coverage_pct": round(sum(r["state"] == "ok" for r in rows) / n * 100, 1) if n else None},
            "groups": sorted(groups.values(), key=lambda g: g["group"]), "students": shown}


class ApaarIn(BaseModel):
    apaar: str | None = Field(default=None, max_length=20)
    consent_on: dt.date | None = None


async def _set(db: AsyncSession, student_id: str, apaar: str | None, consent_on: dt.date | None, set_consent: bool) -> None:
    patch: dict[str, Any] = {"apaar": apaar or ""}
    if set_consent:
        patch["apaarConsentOn"] = consent_on.isoformat() if consent_on else ""
    res = await db.execute(text("UPDATE students SET profile = COALESCE(profile, '{}'::jsonb) || CAST(:p AS jsonb), updated_at = now() WHERE id = CAST(:i AS uuid)"),
                           {"p": json.dumps(patch), "i": student_id})
    if not res.rowcount:
        raise NotFoundError("Student not found")


async def _check(db: AsyncSession, student_id: str, apaar: str) -> None:
    if not _ID.match(apaar):
        raise ValidationError("An APAAR ID is 12 digits")
    other = (await db.execute(text(
        "SELECT first_name || COALESCE(' ' || last_name, '') FROM students WHERE id <> CAST(:i AS uuid) AND regexp_replace(COALESCE(profile->>'apaar', ''), '[\\s-]', '', 'g') = :a LIMIT 1"),
        {"i": student_id, "a": apaar})).scalar_one_or_none()
    if other:
        raise ValidationError(f"{other} already has APAAR ID {apaar}")


@router.put("/students/{student_id}")
async def set_apaar(student_id: str, body: ApaarIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    a = _clean(body.apaar)
    if a:
        await _check(db, student_id, a)
    if body.consent_on and body.consent_on > dt.date.today():
        raise ValidationError("Consent cannot be dated in the future")
    await _set(db, student_id, a, body.consent_on, "consent_on" in body.model_fields_set)
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="student.apaar", entity_type="student",
                       entity_id=student_id, summary=f"APAAR ID {'set to ' + a if a else 'cleared'}" + (f", consent {body.consent_on}" if body.consent_on else ""))
    rows = [r for r in await _all(db) if r["id"] == student_id]
    return rows[0] if rows else {"id": student_id, "apaar": a or None}


class ImportRow(BaseModel):
    admission_no: str = Field(max_length=40)
    apaar: str = Field(max_length=20)


class ImportIn(BaseModel):
    rows: list[ImportRow] = Field(min_length=1, max_length=5000)
    commit: bool = False


@router.post("/import")
async def import_ids(body: ImportIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """APAAR IDs by admission number, from the file the portal gives back. Without commit, only checks it."""
    students = {r.admission_no.strip().lower(): r for r in (await db.execute(text(
        "SELECT id::text AS id, admission_no, first_name, last_name, regexp_replace(COALESCE(profile->>'apaar', ''), '[\\s-]', '', 'g') AS apaar FROM students"))).all()
        if r.admission_no}
    # Who holds each ID now (more than one student when the records already clash).
    taken: dict[str, set[str]] = {}
    for r in students.values():
        if r.apaar:
            taken.setdefault(r.apaar, set()).add(r.id)
    ok, problems, unchanged = [], [], 0
    in_file: dict[str, str] = {}
    for i, row in enumerate(body.rows, 1):
        a, adm = _clean(row.apaar), row.admission_no.strip()
        s = students.get(adm.lower())
        if s is None:
            problems.append(f"Row {i}: no student with admission number {adm}")
        elif not _ID.match(a):
            problems.append(f"Row {i} ({adm}): {row.apaar!r} is not a 12-digit APAAR ID")
        elif a in in_file and in_file[a] != s.id:
            problems.append(f"Row {i} ({adm}): APAAR ID {a} appears twice in the file")
        elif a in taken and taken[a] - {s.id}:
            problems.append(f"Row {i} ({adm}): APAAR ID {a} already belongs to another student")
        elif s.apaar == a:
            unchanged += 1
        else:
            in_file[a] = s.id
            ok.append({"student_id": s.id, "admission_no": s.admission_no, "name": f"{s.first_name} {s.last_name or ''}".strip(), "apaar": a, "replaces": s.apaar or None})
    if body.commit:
        if problems:
            raise ValidationError(f"Fix the {len(problems)} problem row(s) first")
        for x in ok:
            await _set(db, x["student_id"], x["apaar"], None, False)
        await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="student.apaar_import", entity_type="student",
                           summary=f"APAAR IDs imported for {len(ok)} students")
    return {"to_update": ok, "unchanged": unchanged, "problems": problems[:200], "problem_count": len(problems), "committed": body.commit}
