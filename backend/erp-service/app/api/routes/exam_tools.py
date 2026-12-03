"""Exam tools beyond typing marks in: a whole exam's marks from a spreadsheet, the
class merit list, the performance analysis, and awards from the result.

An exam is set per section (or once for a class). The merit list and the analysis
take the exam a user picks and gather the same exam (same session, class and name)
across all the class's sections, so "Class 10 Half Yearly" is ranked as one class,
with each student's section rank beside the class rank.

Marks import. The sheet has one row per student, found by admission number (or roll
number), and one column per paper, matched by subject name. A number is the mark,
AB is absent, a blank leaves that mark as it is. Nothing is written if any cell is
wrong; a dry run shows what would change first.

Awards. The top places in the class, the topper of each subject and anyone above a
distinction mark are recorded as achievements (Students > Achievements), so they
show on the student's portfolio. Running it again adds nothing twice.
"""

from __future__ import annotations

import re
from datetime import date as date_cls
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.exam_papers import (
    _bands_for, _exam_or_404, _grade_for, _papers, _recompute, _results, _roster, assert_marks_open, marking_sections,
)
from app.models import Exam, ExamMark, Section
from app.repositories import ExamMarkRepository

router = APIRouter(prefix="/api/erp/exams", tags=["exam-tools"])

_marks = require(Permission.SUBMISSION_READ)
_grade = require(Permission.GRADE_WRITE)
_award = require(Permission.STUDENT_WRITE)

ABSENT = {"ab", "a", "abs", "absent"}


def _norm(s: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


# --------------------------------------------------------------------------- marks import

class ImportRow(BaseModel):
    key: str = Field(min_length=1, max_length=64)  # admission number, or roll number
    marks: dict[str, str] = Field(default_factory=dict)  # paper_id -> cell text


class ImportIn(BaseModel):
    rows: list[ImportRow] = Field(max_length=3000)
    dry_run: bool = True


@router.post("/{exam_id}/marks-import")
async def import_marks(exam_id: str, body: ImportIn, principal: Principal = Depends(_grade),
                       db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    exam = await _exam_or_404(db, exam_id)
    assert_marks_open(exam)
    papers = {str(p.id): p for p in await _papers(db, exam.id)}
    if not papers:
        raise ValidationError("This exam has no papers yet; add its subjects first")
    roster = await _roster(db, exam)
    # A teacher imports only the subjects and sections they mark.
    scopes = {pid: await marking_sections(db, principal, p.subject_id) for pid, p in papers.items()}
    by_adm = {_norm(s.admission_no): s for s in roster if s.admission_no}
    by_roll = {_norm(s.roll_no): s for s in roster if s.roll_no}
    existing = {(str(m.paper_id), str(m.student_id)): m for m in (await db.execute(
        select(ExamMark).where(ExamMark.paper_id.in_([p.id for p in papers.values()]))
    )).scalars()}

    errors: list[dict] = []
    unknown: list[str] = []
    seen: set[str] = set()
    plan: list[tuple[Any, Any, float | None, bool]] = []  # (paper, student, mark, absent)
    for i, row in enumerate(body.rows, start=2):  # row 1 of the sheet is the heading
        s = by_adm.get(_norm(row.key)) or by_roll.get(_norm(row.key))
        if s is None:
            unknown.append(row.key)
            continue
        if str(s.id) in seen:
            errors.append({"row": i, "student": row.key, "subject": "", "value": "", "message": "This student is in the sheet twice"})
            continue
        seen.add(str(s.id))
        for pid, cell in row.marks.items():
            p = papers.get(pid)
            v = (cell or "").strip()
            if p is None or v == "":
                continue
            scope = scopes.get(pid)
            if scope is not None and str(s.section_id) not in scope:
                errors.append({"row": i, "student": row.key, "subject": p.subject_name, "value": v,
                               "message": "You don't teach this subject in this student's section"})
                continue
            if v.lower() in ABSENT:
                plan.append((p, s, None, True))
                continue
            try:
                mark = float(v)
            except ValueError:
                errors.append({"row": i, "student": row.key, "subject": p.subject_name, "value": v, "message": "Not a number (use AB for absent)"})
                continue
            if mark < 0 or mark > float(p.max_marks or 0):
                errors.append({"row": i, "student": row.key, "subject": p.subject_name, "value": v,
                               "message": f"Out of range (0 to {float(p.max_marks or 0):g})"})
                continue
            plan.append((p, s, mark, False))

    changes = 0
    for p, s, mark, absent in plan:
        cur = existing.get((str(p.id), str(s.id)))
        if cur is None or bool(cur.is_absent) != absent or (None if cur.marks_obtained is None else float(cur.marks_obtained)) != mark:
            changes += 1
    out = {"rows": len(body.rows), "matched": len(seen), "unknown": unknown, "errors": errors, "marks": len(plan),
           "changes": changes, "missing": [s.admission_no for s in roster if str(s.id) not in seen][:200], "saved": False}
    if body.dry_run or errors or not plan:
        return out

    bands = await _bands_for(db, exam)
    repo = ExamMarkRepository(db)
    sid = active_school_id(principal)
    for p, s, mark, absent in plan:
        mx = float(p.max_marks or 0)
        fields = {"marks_obtained": mark, "is_absent": absent,
                  "grade_letter": _grade_for((mark / mx * 100) if (mark is not None and mx) else None, bands)}
        cur = existing.get((str(p.id), str(s.id)))
        if cur is not None:
            await repo.update(cur, **fields)
            # update() leaves None values alone, and an absentee's old mark must go.
            cur.marks_obtained, cur.is_absent, cur.grade_letter = mark, absent, fields["grade_letter"]
        else:
            await repo.create(school_id=sid, paper_id=p.id, student_id=s.id, **fields)
    await _recompute(db, exam)
    if exam.result_status == "upcoming":
        exam.result_status = "not_published"
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="exam.marks_import", entity_type="exam",
                       entity_id=exam_id, summary=f"{len(plan)} marks imported from a sheet for {exam.name} ({changes} changed)")
    out["saved"] = True
    return out


# --------------------------------------------------------------------------- the class cohort

async def _cohort(db: AsyncSession, exam_id: str) -> dict:
    """The exam picked and its siblings in the other sections of the class, with every result."""
    exam = await _exam_or_404(db, exam_id)
    class_id = exam.class_id
    if class_id is None and exam.section_id is not None:
        class_id = (await db.execute(select(Section.class_id).where(Section.id == exam.section_id))).scalar_one_or_none()
    exams = [exam]
    if class_id is not None:
        section_ids = select(Section.id).where(Section.class_id == class_id)
        sibs = (await db.execute(select(Exam).where(
            Exam.id != exam.id,
            Exam.academic_year_id.is_(None) if exam.academic_year_id is None else Exam.academic_year_id == exam.academic_year_id,
            (Exam.class_id == class_id) | Exam.section_id.in_(section_ids),
        ))).scalars()
        exams += [e for e in sibs if _norm(e.name) == _norm(exam.name)]
    names = {r.id: (r.sec, r.cls) for r in (await db.execute(text(
        "SELECT s.id::text AS id, s.name AS sec, c.name AS cls FROM sections s JOIN classes c ON c.id = s.class_id "
        + ("WHERE s.class_id = CAST(:c AS uuid)" if class_id else "WHERE FALSE")), {"c": str(class_id) if class_id else None})).all()}
    student_sec = {}
    rows: list[dict] = []
    seen: set[str] = set()
    for e in exams:
        for s in await _roster(db, e):
            student_sec[str(s.id)] = str(s.section_id) if s.section_id else None
        for r in await _results(db, e):
            if r.student_id in seen:
                continue
            seen.add(r.student_id)
            sec = student_sec.get(r.student_id)
            rows.append({"result": r, "exam_id": str(e.id), "section_id": sec, "section": names.get(sec, (None, None))[0]})
    class_name = next(iter(names.values()), (None, None))[1]
    return {"exam": exam, "exams": exams, "rows": rows, "class_name": class_name,
            "sections": sorted({r["section"] for r in rows if r["section"]})}


def _rank(items: list[dict], key: str, out: str) -> None:
    last, place = None, 0
    for i, x in enumerate(sorted([x for x in items if x[key] is not None], key=lambda x: -x[key]), start=1):
        if x[key] != last:
            place, last = i, x[key]
        x[out] = place


@router.get("/merit-list")
async def merit_list(exam_id: str = Query(...), _: Principal = Depends(_marks), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _cohort(db, exam_id)
    items = [{"student_id": r["result"].student_id, "name": r["result"].student_name, "admission_no": r["result"].admission_no,
              "roll_no": r["result"].roll_no, "section": r["section"], "section_id": r["section_id"],
              "total": r["result"].total_marks, "max": r["result"].total_max, "percentage": r["result"].percentage,
              "grade": r["result"].grade_letter, "passed": r["result"].passed, "class_rank": None, "section_rank": None,
              "subjects": {x.subject: (None if x.is_absent else x.marks_obtained) for x in r["result"].subjects}}
             for r in c["rows"]]
    _rank(items, "percentage", "class_rank")
    for sec in {x["section_id"] for x in items}:
        _rank([x for x in items if x["section_id"] == sec], "percentage", "section_rank")
    items.sort(key=lambda x: (x["class_rank"] is None, x["class_rank"] or 0, x["name"] or ""))
    # Subject toppers: the highest mark in each subject across the class.
    best: dict[str, dict] = {}
    for r in c["rows"]:
        for x in r["result"].subjects:
            if x.marks_obtained is None or x.is_absent:
                continue
            pct = x.marks_obtained / x.max_marks * 100 if x.max_marks else 0
            b = best.setdefault(x.subject, {"subject": x.subject, "pct": -1, "marks": None, "max": x.max_marks, "students": [], "sat": 0})
            b["sat"] += 1
            if pct > b["pct"]:
                b.update(pct=pct, marks=x.marks_obtained, max=x.max_marks, students=[r["result"].student_name])
            elif pct == b["pct"]:
                b["students"].append(r["result"].student_name)
    e = c["exam"]
    return {"exam_id": str(e.id), "exam_name": e.name, "class_name": c["class_name"], "sections": c["sections"],
            "published": all(x.result_status == "published" for x in c["exams"]), "exam_ids": [str(x.id) for x in c["exams"]],
            "subjects": list(dict.fromkeys(x.subject for r in c["rows"] for x in r["result"].subjects)),
            "rows": items, "subject_toppers": [{k: v for k, v in b.items() if k != "pct"} for b in best.values()]}


BUCKETS = [(90, 101, "90-100"), (75, 90, "75-89"), (60, 75, "60-74"), (45, 60, "45-59"), (33, 45, "33-44"), (0, 33, "Below 33")]


@router.get("/analysis")
async def analysis(exam_id: str = Query(...), _: Principal = Depends(_marks), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _cohort(db, exam_id)
    results = [r for r in c["rows"] if r["result"].percentage is not None]
    pcts = [r["result"].percentage for r in results]
    subj: dict[str, dict] = {}
    for r in c["rows"]:
        for x in r["result"].subjects:
            s = subj.setdefault(x.subject, {"subject": x.subject, "max": x.max_marks, "marks": [], "absent": 0, "passed": 0, "grades": {}})
            if x.is_absent:
                s["absent"] += 1
            elif x.marks_obtained is not None:
                s["marks"].append(x.marks_obtained)
                s["passed"] += 1 if x.passed else 0
                if x.grade_letter:
                    s["grades"][x.grade_letter] = s["grades"].get(x.grade_letter, 0) + 1
    subjects = []
    for s in subj.values():
        m = s.pop("marks")
        n = len(m)
        subjects.append({**s, "appeared": n, "average": round(sum(m) / n, 1) if n else None,
                         "average_pct": round(sum(m) / n / s["max"] * 100, 1) if n and s["max"] else None,
                         "highest": max(m) if m else None, "lowest": min(m) if m else None,
                         "pass_pct": round(s["passed"] / n * 100, 1) if n else None})
    sections = []
    for sec in c["sections"]:
        rs = [r for r in results if r["section"] == sec]
        if rs:
            top = max(rs, key=lambda r: r["result"].percentage)
            sections.append({"section": sec, "students": len(rs), "average_pct": round(sum(r["result"].percentage for r in rs) / len(rs), 1),
                             "pass_pct": round(sum(1 for r in rs if r["result"].passed) / len(rs) * 100, 1),
                             "topper": top["result"].student_name, "topper_pct": top["result"].percentage})
    ranked = sorted(results, key=lambda r: -r["result"].percentage)
    brief = lambda r: {"student_id": r["result"].student_id, "name": r["result"].student_name, "section": r["section"],  # noqa: E731
                       "percentage": r["result"].percentage, "grade": r["result"].grade_letter}
    failing = [r for r in results if not r["result"].passed]
    e = c["exam"]
    return {
        "exam_id": str(e.id), "exam_name": e.name, "class_name": c["class_name"],
        "students": len(c["rows"]), "with_result": len(results),
        "average_pct": round(sum(pcts) / len(pcts), 1) if pcts else None,
        "pass_pct": round(sum(1 for r in results if r["result"].passed) / len(results) * 100, 1) if results else None,
        "highest_pct": max(pcts) if pcts else None, "lowest_pct": min(pcts) if pcts else None,
        "distribution": [{"band": label, "count": sum(1 for p in pcts if lo <= p < hi)} for lo, hi, label in BUCKETS],
        "subjects": subjects, "sections": sections,
        "top": [brief(r) for r in ranked[:5]],
        "need_help": [{**brief(r), "failed_in": [x.subject for x in r["result"].subjects if not x.passed]}
                      for r in sorted(failing, key=lambda r: r["result"].percentage)[:15]],
    }


# --------------------------------------------------------------------------- awards

class AwardsIn(BaseModel):
    exam_id: str
    top_n: int = Field(default=3, ge=0, le=10)
    subject_toppers: bool = True
    distinction_pct: float | None = Field(default=None, ge=50, le=100)
    dry_run: bool = True


ORD = {1: "1st", 2: "2nd", 3: "3rd"}
# An award ranks a child against others: alone in a class, "Topper in Science"
# for 54/100 meant nothing (Parent BUG-038). Ranks and subject toppers need at
# least this many children marked, and a topper must have passed the paper.
MIN_FIELD = 2
TOPPER_MIN_PCT = 33


def plan_awards(ml: dict, *, top_n: int, subject_toppers: bool, distinction_pct: float | None) -> list[dict]:
    """The awards a merit list earns, by the rules above."""
    who = ml["class_name"] or "the class"
    awards: list[dict] = []
    by_name = {r["name"]: r for r in ml["rows"]}
    ranked = sum(1 for r in ml["rows"] if r["class_rank"] is not None)
    for r in ml["rows"]:
        rk = r["class_rank"]
        if rk is not None and rk <= top_n and ranked >= MIN_FIELD:
            awards.append({"student_id": r["student_id"], "name": r["name"], "points": max(2, 12 - 2 * rk),
                           "title": f"{ORD.get(rk, f'{rk}th')} in {who}, {ml['exam_name']}",
                           "note": f"{r['percentage']}%{' (shared)' if sum(1 for x in ml['rows'] if x['class_rank'] == rk) > 1 else ''}"})
        if distinction_pct and r["percentage"] is not None and r["percentage"] >= distinction_pct:
            awards.append({"student_id": r["student_id"], "name": r["name"], "points": 3,
                           "title": f"Distinction, {ml['exam_name']}", "note": f"{r['percentage']}%"})
    if subject_toppers:
        for t in ml["subject_toppers"]:
            if t.get("sat", MIN_FIELD) < MIN_FIELD or not t.get("max") or (t["marks"] or 0) / t["max"] * 100 < TOPPER_MIN_PCT:
                continue
            for n in t["students"]:
                r = by_name.get(n)
                if r:
                    awards.append({"student_id": r["student_id"], "name": n, "points": 4,
                                   "title": f"Topper in {t['subject']}, {ml['exam_name']}", "note": f"{t['marks']:g} / {t['max']:g}"})
    return awards


async def _tell_families(db: AsyncSession, school_id, awards: list[dict]) -> int:
    """Tell each awarded student and their guardians (Principal BUG-115).

    Awards were written as achievements and shown only where someone went to
    look (the student's profile, the parent's portfolio), so the school saw
    nothing arrive. A notification per student names what they won and where to
    see it."""
    by_student: dict[str, list[str]] = {}
    for a in awards:
        by_student.setdefault(a["student_id"], []).append(a["title"])
    if not by_student:
        return 0
    rows = (await db.execute(text(
        "SELECT s.id::text AS sid, s.user_id::text AS uid FROM students s "
        "WHERE s.id = ANY(CAST(:ids AS uuid[])) AND s.user_id IS NOT NULL "
        "UNION SELECT sg.student_id::text, g.user_id::text FROM student_guardians sg "
        "JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE sg.student_id = ANY(CAST(:ids AS uuid[])) AND g.user_id IS NOT NULL"
    ), {"ids": list(by_student)})).all()
    users: dict[str, list[str]] = {}
    for r in rows:
        users.setdefault(r.sid, []).append(r.uid)
    sent = 0
    for st, titles in by_student.items():
        if not users.get(st):
            continue
        sent += await notify_users(
            db, school_id=school_id, user_ids=users[st], kind="achievement",
            title=f"Award: {titles[0]}" + (f" and {len(titles) - 1} more" if len(titles) > 1 else ""),
            body="; ".join(titles) + ". See Achievements on the profile.", reference_id=st,
        )
    return sent


@router.post("/awards")
async def give_awards(body: AwardsIn, principal: Principal = Depends(_award), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    ml = await merit_list(body.exam_id, principal, db)
    exam = await _exam_or_404(db, body.exam_id)
    who = ml["class_name"] or "the class"
    on = exam.end_date or exam.start_date or date_cls.today()
    # An award names a rank and marks; saved before the result is out, the
    # family's portfolio showed "rank 1, 54/100" beside "No exam results yet"
    # (Parent BUG-036). A preview is still allowed.
    if not body.dry_run and not ml["published"]:
        raise ValidationError("Publish this exam's result first: awards name ranks and marks that families cannot see yet.")
    awards = plan_awards(ml, top_n=body.top_n, subject_toppers=body.subject_toppers, distinction_pct=body.distinction_pct)
    have = {(r.sid, r.title) for r in (await db.execute(text(
        "SELECT student_id::text AS sid, title FROM student_records WHERE kind = 'achievement' AND student_id = ANY(CAST(:ids AS uuid[]))"
    ), {"ids": list({a["student_id"] for a in awards}) or ["00000000-0000-0000-0000-000000000000"]})).all()}
    new = [a for a in awards if (a["student_id"], a["title"][:200]) not in have]
    if not body.dry_run and new:
        sid = active_school_id(principal)
        for a in new:
            await db.execute(text(
                "INSERT INTO student_records (school_id, student_id, kind, title, category, points, occurred_on, note, recorded_by) "
                "VALUES (:s, CAST(:st AS uuid), 'achievement', :t, 'Academic', :p, :d, :n, :by)"
            ), {"s": sid, "st": a["student_id"], "t": a["title"][:200], "p": a["points"], "d": on, "n": a["note"], "by": principal.user_id})
        await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="exam.awards", entity_type="exam",
                           entity_id=body.exam_id, summary=f"{len(new)} awards recorded for {ml['exam_name']} ({who})")
        await _tell_families(db, sid, new)
    return {"awards": new, "already": len(awards) - len(new), "saved": not body.dry_run and bool(new)}
