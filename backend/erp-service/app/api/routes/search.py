"""Global search (master spec §41).

One box, several entities, and the rule the spec puts in bold: "permission
filtering is mandatory — a user must never see records outside their authorized
scope".

So every group is behind the permission that already governs its own screen, and a
caller who lacks it does not get an empty group, it gets no group at all — an empty
"Invoices" heading tells a teacher that invoices exist and they cannot see them,
which is a small leak of its own.

Tenancy needs no filtering here: every table is under RLS and the session carries
the school, so a query cannot reach another school's rows even if this code forgot.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends, Query
from skolar_common.doc_variables import DOCUMENT_TYPES
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_section_ids
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db
from app.models import (
    Certificate,
    IssuedDocument,
    SchoolClass,
    Section,
    Staff,
    Student,
    Subject,
)

router = APIRouter(prefix="/api/erp/search", tags=["search"])

# Short enough to be a typo, long enough not to return the whole school: two
# characters of a 4,000-student roster is not a search, it is an export.
MIN_QUERY = 2
PER_GROUP = 8


@dataclass
class Hit:
    kind: str
    id: str
    title: str
    subtitle: str
    href: str


def _like(term: str) -> str:
    # Escaped so a name containing % or _ searches for those characters rather
    # than matching everything.
    cleaned = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{cleaned}%"


@router.get("")
async def search(
    q: str = Query(min_length=MIN_QUERY, max_length=80),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Search across the entities this caller is allowed to see."""
    term = q.strip()
    pattern = _like(term)
    groups: list[dict] = []

    async def add(kind: str, label: str, hits: list[Hit]) -> None:
        if hits:
            groups.append({
                "kind": kind, "label": label,
                "items": [h.__dict__ for h in hits],
            })

    # ---- Students ----
    if principal.has(Permission.STUDENT_READ) or principal.has(Permission.ERP_READ):
        stmt = select(Student).where(
            or_(
                Student.first_name.ilike(pattern),
                Student.last_name.ilike(pattern),
                Student.admission_no.ilike(pattern),
                Student.roll_no.ilike(pattern),
            )
        )
        # A teacher searches their own sections. Narrowing in the UI would not be
        # access control — the endpoint is one fetch away in a browser console.
        # ``None`` means no restriction applies (the office, the principal); an
        # empty set means a teacher who teaches nothing, and the two must not be
        # conflated, which is why this branches on `is None` explicitly.
        mine = await my_section_ids(principal, db)
        if mine is not None:
            stmt = (
                stmt.where(Student.section_id.in_(mine)) if mine
                else stmt.where(text("false"))
            )
        rows = list((await db.execute(stmt.limit(PER_GROUP))).scalars())
        sections = {
            s.id: s for s in (
                await db.execute(
                    select(Section).where(Section.id.in_([r.section_id for r in rows if r.section_id]))
                )
            ).scalars()
        } if rows else {}
        classes = {
            c.id: c.name for c in (
                await db.execute(
                    select(SchoolClass).where(
                        SchoolClass.id.in_([s.class_id for s in sections.values()])
                    )
                )
            ).scalars()
        } if sections else {}
        await add("students", "Students", [
            Hit(
                "student", str(r.id),
                f"{r.first_name} {r.last_name or ''}".strip(),
                " · ".join(filter(None, [
                    r.admission_no,
                    (
                        f"{classes.get(sections[r.section_id].class_id, '')} "
                        f"{sections[r.section_id].name}".strip()
                        if r.section_id in sections else None
                    ),
                    None if r.status == "active" else r.status,
                ])),
                f"/students/{r.id}",
            )
            for r in rows
        ])

    # ---- Staff ----
    if principal.has(Permission.STAFF_READ):
        rows = list((await db.execute(
            select(Staff).where(
                or_(
                    Staff.first_name.ilike(pattern),
                    Staff.last_name.ilike(pattern),
                    Staff.employee_no.ilike(pattern),
                    Staff.email.ilike(pattern),
                )
            ).limit(PER_GROUP)
        )).scalars())
        await add("staff", "Staff", [
            Hit("staff", str(r.id), f"{r.first_name} {r.last_name or ''}".strip(),
                " · ".join(filter(None, [r.employee_no, r.designation])), f"/staff?q={r.employee_no}")
            for r in rows
        ])

    # ---- Classes, sections and subjects ----
    if principal.has(Permission.ERP_READ):
        classes = list((await db.execute(
            select(SchoolClass).where(
                or_(SchoolClass.name.ilike(pattern), SchoolClass.code.ilike(pattern))
            ).limit(PER_GROUP)
        )).scalars())
        await add("classes", "Classes", [
            Hit("class", str(c.id), c.name, c.code or "", "/academics/class") for c in classes
        ])
        subjects = list((await db.execute(
            select(Subject).where(
                or_(Subject.name.ilike(pattern), Subject.code.ilike(pattern))
            ).limit(PER_GROUP)
        )).scalars())
        await add("subjects", "Subjects", [
            Hit("subject", str(s.id), s.name, s.code or "", "/academics/subject") for s in subjects
        ])

    # ---- Certificates and issued documents ----
    if principal.has(Permission.STUDENT_READ):
        certs = list((await db.execute(
            select(Certificate).where(
                or_(
                    Certificate.certificate_no.ilike(pattern),
                    Certificate.student_name.ilike(pattern),
                    Certificate.adm_no.ilike(pattern),
                )
            ).limit(PER_GROUP)
        )).scalars())
        await add("certificates", "Certificates", [
            Hit("certificate", str(c.id), c.certificate_no,
                " · ".join(filter(None, [c.student_name, c.cert_type, c.status])),
                "/certificates")
            for c in certs
        ])
        docs = list((await db.execute(
            select(IssuedDocument).where(
                or_(
                    IssuedDocument.document_no.ilike(pattern),
                    IssuedDocument.subject_name.ilike(pattern),
                )
            ).limit(PER_GROUP)
        )).scalars())
        await add("documents", "Issued documents", [
            Hit("document", str(d.id), d.document_no,
                " · ".join(filter(None, [
                    d.subject_name, DOCUMENT_TYPES.get(d.doc_type, d.doc_type),
                    "revoked" if d.revoked_at else None,
                ])),
                # /documents/{id} has no page. A certificate's issued document
                # opens from its row on Certificates, so a hit goes there.
                "/certificates")
            for d in docs
        ])

    # ---- Invoices (the payments service's table, same database) ----
    if principal.has(Permission.FEE_READ):
        sql = """
            SELECT id, invoice_no, student_name, title, amount, status
              FROM invoices
             WHERE school_id = CAST(:sid AS uuid)
               AND (invoice_no ILIKE :q OR student_name ILIKE :q OR title ILIKE :q)
             ORDER BY created_at DESC
             LIMIT :n
        """
        params = {"sid": active_school_id(principal), "q": pattern, "n": PER_GROUP}
        if not principal.has(Permission.FEE_MANAGE):
            # A parent or student searches only what is theirs. Resolved from their
            # own user id, never from anything in the request.
            sql = """
                SELECT i.id, i.invoice_no, i.student_name, i.title, i.amount, i.status
                  FROM invoices i
                 WHERE i.school_id = CAST(:sid AS uuid)
                   AND (i.invoice_no ILIKE :q OR i.student_name ILIKE :q OR i.title ILIKE :q)
                   AND (
                        i.recipient_user_id = CAST(:uid AS uuid)
                     OR i.student_id IN (
                            SELECT s.id FROM students s WHERE s.user_id = CAST(:uid AS uuid)
                            UNION
                            SELECT sg.student_id FROM student_guardians sg
                              JOIN guardians g ON g.id = sg.guardian_id
                             WHERE g.user_id = CAST(:uid AS uuid)
                        )
                   )
                 ORDER BY i.created_at DESC
                 LIMIT :n
            """
            params["uid"] = principal.user_id
        rows = (await db.execute(text(sql), params)).mappings().all()
        await add("invoices", "Invoices", [
            Hit("invoice", str(r["id"]), r["invoice_no"] or r["title"],
                " · ".join(filter(None, [r["student_name"], f"₹{r['amount']}", r["status"]])),
                "/billing")
            for r in rows
        ])

    return {
        "query": term,
        "groups": groups,
        "total": sum(len(g["items"]) for g in groups),
    }
