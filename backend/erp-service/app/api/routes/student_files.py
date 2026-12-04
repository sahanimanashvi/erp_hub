"""A student's documents and portfolio.

Documents. Each file is stored through the storage seam (inline, disk or S3, as the
school is set up) with its type, a status the office sets once it has looked at the
original (pending, verified, rejected; archived takes it out of use without losing
it) and an optional expiry. The files attached on the admission form, kept in
``students.profile.documents``, are listed beside them as they are. The register
shows, for one document type, which students in a class have it and which do not.

Portfolio. One page about one student across the years: class history, attendance
each session, every formal exam with percentage, grade and rank, achievements and
activities, and the teachers' ratings. Families see the same page with only
published results.

Fee dues. What each student owes, used by Promote Students to warn before (or hold
back) a student with unpaid fees.
"""

from __future__ import annotations

import asyncio
import base64
from datetime import date as date_cls
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.storage import read_stored, store_upload
from skolar_common.teacher_scope import assert_section_in_scope, assert_student_in_scope, my_section_ids
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.exam_papers import _results
from app.api.routes.people import _owned_child
from app.fee_dues import fee_dues
from app.models import Exam

router = APIRouter(prefix="/api/erp", tags=["student-files"])

_view = require(Permission.STUDENT_READ)
_edit = require(Permission.STUDENT_WRITE)
# The files themselves (Aadhaar, birth, caste and income certificates, parents'
# ID scans) and the school-wide register of who has which are the office's:
# STUDENT_WRITE, the admission desk and the principal. They were STUDENT_READ,
# which every teacher and staff login holds, and no teacher screen opens them.
_office = require(Permission.STUDENT_WRITE)
# Fee dues are the finance office's. Promote Students reads them to warn about
# unpaid fees and carries on without them; no teacher screen asks.
_fees = require(Permission.FEE_MANAGE)

DOC_TYPES = {
    "birth_certificate": "Birth certificate", "transfer_certificate": "Transfer certificate", "aadhaar": "Aadhaar card",
    "photo": "Photograph", "address_proof": "Address proof", "caste_certificate": "Caste certificate",
    "income_certificate": "Income certificate", "medical": "Medical certificate", "previous_marksheet": "Previous mark sheet",
    "migration_certificate": "Migration certificate", "passport": "Passport", "parent_id": "Parent's ID proof", "other": "Other",
}
_TYPES = {"application/pdf", "image/jpeg", "image/png", "image/webp", "application/msword",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
_MAX_B64 = 14_000_000  # about 10 MB of file


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


# --------------------------------------------------------------------------- documents

class DocIn(BaseModel):
    doc_type: str = Field(min_length=2, max_length=40)
    title: str | None = Field(default=None, max_length=200)
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=3, max_length=120)
    file_data: str = Field(min_length=4)
    expires_on: date_cls | None = None
    note: str | None = Field(default=None, max_length=500)


class DocPatch(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(pending|verified|rejected|archived)$")
    note: str | None = Field(default=None, max_length=500)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    doc_type: str | None = Field(default=None, max_length=40)
    expires_on: date_cls | None = None


_DOC_COLS = ("d.id::text AS id, d.student_id::text AS student_id, d.doc_type, d.title, d.file_name, d.content_type, d.size_bytes, "
             "d.status, d.note, d.expires_on, d.created_at, d.verified_at")


def _doc_out(d: Any) -> dict:
    today = date_cls.today()
    return {"id": d.id, "student_id": d.student_id, "doc_type": d.doc_type, "type_label": DOC_TYPES.get(d.doc_type, d.doc_type),
            "title": d.title, "file_name": d.file_name, "content_type": d.content_type, "size_bytes": d.size_bytes,
            "status": d.status, "note": d.note, "expires_on": _iso(d.expires_on),
            "expired": bool(d.expires_on and d.expires_on < today), "uploaded_at": _iso(d.created_at),
            "verified_at": _iso(d.verified_at), "source": "upload"}


async def _student(db: AsyncSession, student_id: str) -> Any:
    s = (await db.execute(text(
        "SELECT s.id::text AS id, s.first_name, s.last_name, s.admission_no, s.gender, s.date_of_birth, s.section_id::text AS section_id, "
        "s.status, s.profile, sec.name AS section_name, c.name AS class_name FROM students s "
        "LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN classes c ON c.id = sec.class_id WHERE s.id = CAST(:s AS uuid)"
    ), {"s": student_id})).first()
    if s is None:
        raise NotFoundError("Student not found")
    return s


async def _documents(db: AsyncSession, student_id: str, *, archived: bool) -> list[dict]:
    s = await _student(db, student_id)
    rows = (await db.execute(text(
        f"SELECT {_DOC_COLS} FROM student_documents d WHERE d.student_id = CAST(:s AS uuid)"
        + ("" if archived else " AND d.status <> 'archived'") + " ORDER BY d.created_at DESC"
    ), {"s": student_id})).all()
    out = [_doc_out(r) for r in rows]
    for i, d in enumerate((s.profile or {}).get("documents") or []):
        if isinstance(d, dict) and d.get("url"):
            out.append({"id": f"profile-{i}", "student_id": s.id, "doc_type": "other", "type_label": "Admission form",
                        "title": d.get("name") or f"Document {i + 1}", "file_name": d.get("name") or "document",
                        "content_type": d.get("type") or "", "size_bytes": 0, "status": "pending", "note": None,
                        "expires_on": None, "expired": False, "uploaded_at": None, "verified_at": None, "source": "admission_form",
                        "url": d["url"]})
    return out


@router.get("/student-documents/types")
async def doc_types(_: Principal = Depends(_view)) -> list[dict]:
    return [{"key": k, "label": v} for k, v in DOC_TYPES.items()]


@router.get("/students/{student_id}/documents")
async def list_documents(student_id: str, archived: bool = False, principal: Principal = Depends(_view),
                         db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    # A teacher lists the files of their own pupils only (the student page's
    # own rule); this answered for any student id in the school.
    await assert_student_in_scope(student_id, principal, db)
    return await _documents(db, student_id, archived=archived)


@router.post("/students/{student_id}/documents", status_code=status.HTTP_201_CREATED)
async def upload_document(student_id: str, body: DocIn, principal: Principal = Depends(_edit),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    s = await _student(db, student_id)
    if body.doc_type not in DOC_TYPES:
        raise ValidationError("Choose the kind of document")
    if body.content_type not in _TYPES:
        raise ValidationError("Upload a PDF, a photo (JPG, PNG) or a Word file")
    raw = body.file_data.split(",", 1)[1] if body.file_data.startswith("data:") else body.file_data
    if len(raw) > _MAX_B64:
        raise ValidationError("That file is larger than the 10 MB limit")
    try:
        size = len(base64.b64decode(raw, validate=True))
    except Exception as e:  # noqa: BLE001
        raise ValidationError("The file did not arrive whole; try again") from e
    sid = active_school_id(principal)
    ref = await asyncio.to_thread(store_upload, raw_b64=raw, filename=body.file_name, content_type=body.content_type,
                                  key_prefix="student-documents", school_id=sid)
    title = (body.title or "").strip() or DOC_TYPES[body.doc_type]
    doc_id = (await db.execute(text(
        "INSERT INTO student_documents (school_id, student_id, doc_type, title, file_name, content_type, size_bytes, file_ref, note, expires_on, uploaded_by) "
        "VALUES (:sc, CAST(:s AS uuid), :t, :ti, :fn, :ct, :sz, :ref, :n, :ex, :by) RETURNING id::text"
    ), {"sc": sid, "s": student_id, "t": body.doc_type, "ti": title, "fn": body.file_name.strip(), "ct": body.content_type,
        "sz": size, "ref": ref, "n": (body.note or "").strip() or None, "ex": body.expires_on, "by": principal.user_id})).scalar_one()
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="student.document_upload", entity_type="student",
                       entity_id=student_id, summary=f"{title} uploaded for {s.first_name} {s.last_name or ''}".strip())
    row = (await db.execute(text(f"SELECT {_DOC_COLS} FROM student_documents d WHERE d.id = CAST(:i AS uuid)"), {"i": doc_id})).one()
    return _doc_out(row)


@router.patch("/student-documents/{doc_id}")
async def update_document(doc_id: str, body: DocPatch, principal: Principal = Depends(_edit),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    vals = body.model_dump(exclude_unset=True)
    if not vals:
        raise ValidationError("Nothing to change")
    if "doc_type" in vals and vals["doc_type"] not in DOC_TYPES:
        raise ValidationError("Choose the kind of document")
    if vals.get("status") == "rejected" and not (vals.get("note") or "").strip():
        raise ValidationError("Say why it was rejected, so the family can send the right one")
    sets = [f"{k} = :{k}" for k in vals]
    if "status" in vals:
        sets.append("verified_by = CASE WHEN CAST(:new_status AS text) IN ('verified','rejected') THEN CAST(:by AS uuid) ELSE verified_by END")
        sets.append("verified_at = CASE WHEN CAST(:new_status AS text) IN ('verified','rejected') THEN now() ELSE verified_at END")
    row = (await db.execute(text(
        f"UPDATE student_documents d SET {', '.join(sets)}, updated_at = now() WHERE d.id = CAST(:id AS uuid) RETURNING {_DOC_COLS}"
    ), {**vals, "id": doc_id, "new_status": vals.get("status"), "by": principal.user_id})).first()
    if row is None:
        raise NotFoundError("Document not found")
    if "status" in vals:
        await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action=f"student.document_{vals['status']}",
                           entity_type="student", entity_id=row.student_id, summary=f"{row.title}: {vals['status']}")
    return _doc_out(row)


async def _file(db: AsyncSession, doc_id: str, student_id: str | None = None) -> dict:
    row = (await db.execute(text(
        "SELECT student_id::text AS student_id, file_name, content_type, file_ref FROM student_documents WHERE id = CAST(:i AS uuid)"
    ), {"i": doc_id})).first()
    if row is None or (student_id and row.student_id != student_id):
        raise NotFoundError("Document not found")
    ref = row.file_ref
    if ref.startswith(("http://", "https://", "/")):
        try:
            ref = base64.b64encode(await asyncio.to_thread(read_stored, ref)).decode()
        except Exception as e:  # noqa: BLE001
            raise NotFoundError("The stored file could not be read") from e
    return {"file_name": row.file_name, "file_type": row.content_type, "file_data": ref}


@router.get("/student-documents/{doc_id}/file")
async def document_file(doc_id: str, principal: Principal = Depends(_office),
                        db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    # The document's student decides the scope: a teacher holding an office
    # grant still opens only their own pupils' files.
    owner = (await db.execute(text(
        "SELECT student_id::text AS student_id FROM student_documents WHERE id = CAST(:i AS uuid)"
    ), {"i": doc_id})).first()
    if owner is None:
        raise NotFoundError("Document not found")
    await assert_student_in_scope(owner.student_id, principal, db)
    return await _file(db, doc_id)


@router.get("/student-documents/register")
async def document_register(
    doc_type: str = Query(...),
    section_id: str | None = None,
    principal: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """For one kind of document, every active student (of a section, or the school) and
    whether it is on file: verified, waiting to be checked, rejected, expired, or missing."""
    if doc_type not in DOC_TYPES:
        raise ValidationError("Choose the kind of document")
    # The office reads the whole school; a teacher (with an office grant) one
    # class they teach at a time.
    if section_id is None and await my_section_ids(principal, db) is not None:
        raise ValidationError("Choose one of your classes")
    await assert_section_in_scope(section_id, principal, db)
    rows = (await db.execute(text(
        "SELECT s.id::text AS id, s.first_name, s.last_name, s.admission_no, c.name AS class_name, sec.name AS section_name, "
        "  (SELECT d.status FROM student_documents d WHERE d.student_id = s.id AND d.doc_type = :t AND d.status <> 'archived' "
        "     ORDER BY (d.status = 'verified') DESC, d.created_at DESC LIMIT 1) AS doc_status, "
        "  (SELECT d.expires_on FROM student_documents d WHERE d.student_id = s.id AND d.doc_type = :t AND d.status <> 'archived' "
        "     ORDER BY (d.status = 'verified') DESC, d.created_at DESC LIMIT 1) AS expires_on "
        "FROM students s LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN classes c ON c.id = sec.class_id "
        "WHERE s.status = 'active' AND (CAST(:sec AS uuid) IS NULL OR s.section_id = CAST(:sec AS uuid)) "
        "ORDER BY c.level NULLS LAST, c.name, sec.name, s.first_name LIMIT 3000"
    ), {"t": doc_type, "sec": section_id})).all()
    today = date_cls.today()
    items, counts = [], {"verified": 0, "pending": 0, "rejected": 0, "expired": 0, "missing": 0}
    for r in rows:
        st = r.doc_status or "missing"
        if st == "verified" and r.expires_on and r.expires_on < today:
            st = "expired"
        counts[st] = counts.get(st, 0) + 1
        items.append({"student_id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
                      "class_name": r.class_name, "section_name": r.section_name, "state": st, "expires_on": _iso(r.expires_on)})
    return {"doc_type": doc_type, "label": DOC_TYPES[doc_type], "items": items, "counts": counts}


@router.get("/guardians/me/children/{child_id}/documents")
async def child_documents(child_id: str, principal: Principal = Depends(current_principal),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    return [d for d in await _documents(db, str(c.id), archived=False) if d["source"] == "upload"]


@router.get("/guardians/me/children/{child_id}/documents/{doc_id}/file")
async def child_document_file(child_id: str, doc_id: str, principal: Principal = Depends(current_principal),
                              db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _owned_child(db, principal, child_id)
    return await _file(db, doc_id, str(c.id))


# --------------------------------------------------------------------------- portfolio

def award_of_unpublished(record: dict, unpublished_exams: list[str]) -> bool:
    """An exam award ("Topper in Science, Half Yearly") for an exam whose result
    is not published yet. Awards are titled "<what>, <exam name>"."""
    if record.get("kind") != "achievement":
        return False
    title = str(record.get("title") or "")
    return any(name and title.endswith(f", {name}") for name in unpublished_exams)


async def _portfolio(db: AsyncSession, student_id: str, *, published_only: bool) -> dict:
    s = await _student(db, student_id)
    history = [{"session": r.session, "class_name": r.class_name, "section_name": r.section_name, "status": r.status,
                "enrolled_on": _iso(r.enrolled_on), "left_on": _iso(r.left_on), "start": r.start_date, "end": r.end_date}
               for r in (await db.execute(text(
                   "SELECT ay.name AS session, ay.start_date, ay.end_date, c.name AS class_name, sec.name AS section_name, e.status, "
                   "e.enrolled_on, e.left_on FROM student_enrollments e LEFT JOIN academic_years ay ON ay.id = e.academic_year_id "
                   "LEFT JOIN classes c ON c.id = e.class_id LEFT JOIN sections sec ON sec.id = e.section_id "
                   "WHERE e.student_id = CAST(:s AS uuid) ORDER BY ay.start_date NULLS LAST, e.enrolled_on"), {"s": student_id})).all()]
    # Attendance for each session the student was enrolled in (or overall, if the school keeps no session dates).
    att = []
    spans = [(h["session"], h["start"], h["end"]) for h in history if h["start"]] or [("All", None, None)]
    for name, start, end in spans:
        r = (await db.execute(text(
            "SELECT COUNT(*) FILTER (WHERE status = 'present') AS p, COUNT(*) FILTER (WHERE status = 'late') AS l, "
            "COUNT(*) FILTER (WHERE status = 'absent') AS a FROM attendance WHERE person_type = 'student' AND person_id = CAST(:s AS uuid) "
            "AND (CAST(:f AS date) IS NULL OR date >= CAST(:f AS date)) AND (CAST(:t AS date) IS NULL OR date <= CAST(:t AS date))"
        ), {"s": student_id, "f": start, "t": end})).one()
        days = int(r.p) + int(r.l) + int(r.a)
        if days:
            att.append({"session": name, "days": days, "present": int(r.p), "late": int(r.l), "absent": int(r.a),
                        "percent": round((int(r.p) + int(r.l)) / days * 100, 1)})
    for h in history:
        h.pop("start"), h.pop("end")
    # Every formal exam the student has marks in, with their standing in it.
    exam_ids = [r[0] for r in (await db.execute(text(
        "SELECT DISTINCT p.exam_id FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id WHERE m.student_id = CAST(:s AS uuid)"
    ), {"s": student_id})).all()]
    exams = []
    if exam_ids:
        for exam in (await db.execute(select(Exam).where(Exam.id.in_(exam_ids)).order_by(Exam.start_date.nulls_last()))).scalars():
            if published_only and exam.result_status != "published":
                continue
            rows = await _results(db, exam)
            mine = next((r for r in rows if r.student_id == student_id), None)
            if mine is None or mine.percentage is None:
                continue
            exams.append({"exam_id": str(exam.id), "name": exam.name, "term": exam.exam_term, "date": _iso(exam.start_date),
                          "percentage": mine.percentage, "grade": mine.grade_letter, "rank": mine.rank,
                          "of": sum(1 for r in rows if r.percentage is not None), "passed": mine.passed,
                          "published": exam.result_status == "published",
                          "subjects": [{"subject": x.subject, "marks": x.marks_obtained, "max": x.max_marks, "grade": x.grade_letter,
                                        "absent": x.is_absent} for x in mine.subjects]})
    records = [{"kind": r.kind, "title": r.title, "category": r.category, "points": r.points, "date": _iso(r.occurred_on), "note": r.note}
               for r in (await db.execute(text(
                   "SELECT kind, title, category, points, occurred_on, note FROM student_records WHERE student_id = CAST(:s AS uuid) "
                   "AND kind IN ('achievement','activity') ORDER BY occurred_on DESC NULLS LAST, created_at DESC"), {"s": student_id})).all()]
    if published_only:
        # An award names an exam's rank and marks; a family sees it once that
        # exam's result is out, like the exam itself (Parent BUG-036).
        # Through the model, not raw SQL: a bare "exams" is the LMS table (no
        # name or result_status column), which 500'd the parent's Portfolio
        # (Parent TEST 2 BUG-01). The ERP's exams live in erp_exams.
        hidden = [r.name for r in (await db.execute(
            select(Exam.name).where(Exam.result_status != "published"))).all()]
        records = [r for r in records if not award_of_unpublished(r, hidden)]
    ratings = [{"category": r.category, "average": round(float(r.avg), 1), "count": int(r.n), "latest_term": r.term}
               for r in (await db.execute(text(
                   "SELECT category, AVG(rating) AS avg, COUNT(*) AS n, MAX(term) AS term FROM student_ratings "
                   "WHERE student_id = CAST(:s AS uuid) GROUP BY category ORDER BY category"), {"s": student_id})).all()]
    docs = (await db.execute(text(
        "SELECT COUNT(*) FILTER (WHERE status = 'verified') AS v, COUNT(*) FILTER (WHERE status <> 'archived') AS n "
        "FROM student_documents WHERE student_id = CAST(:s AS uuid)"), {"s": student_id})).one()
    prof = s.profile or {}
    return {
        "student": {"id": s.id, "name": f"{s.first_name} {s.last_name or ''}".strip(), "admission_no": s.admission_no,
                    "class_name": s.class_name, "section_name": s.section_name, "gender": s.gender,
                    "date_of_birth": _iso(s.date_of_birth), "status": s.status, "photo": prof.get("photo") or prof.get("photo_url")},
        "history": history, "attendance": att, "exams": exams,
        "achievements": [r for r in records if r["kind"] == "achievement"],
        "activities": [r for r in records if r["kind"] == "activity"],
        "ratings": ratings, "documents": {"verified": int(docs.v), "on_file": int(docs.n)},
    }


@router.get("/students/{student_id}/portfolio")
async def portfolio(student_id: str, principal: Principal = Depends(_view),
                    db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    # Unpublished marks, ratings and records of one child: a teacher's own pupils only.
    await assert_student_in_scope(student_id, principal, db)
    return await _portfolio(db, student_id, published_only=False)


@router.get("/guardians/me/children/{child_id}/portfolio")
async def child_portfolio(child_id: str, principal: Principal = Depends(current_principal),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _owned_child(db, principal, child_id)
    return await _portfolio(db, str(c.id), published_only=True)


# --------------------------------------------------------------------------- fee dues

@router.get("/students/fee-dues")
async def students_fee_dues(
    academic_year_id: str,
    section_id: str | None = None,
    _: Principal = Depends(_fees),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    ids = [r[0] for r in (await db.execute(text(
        "SELECT student_id::text FROM student_enrollments WHERE academic_year_id = CAST(:y AS uuid) "
        "AND (CAST(:sec AS uuid) IS NULL OR section_id = CAST(:sec AS uuid)) "
        # A school that has not started keeping enrollments still has each student's current class.
        "UNION SELECT id::text FROM students WHERE status = 'active' AND academic_year_id = CAST(:y AS uuid) "
        "AND (CAST(:sec AS uuid) IS NULL OR section_id = CAST(:sec AS uuid))"
    ), {"y": academic_year_id, "sec": section_id})).all()]
    return await fee_dues(db, ids)
