"""Certificates — issue/approve/verify the twelve certificate kinds a school
hands out, with KPI + type-breakdown summaries.

The staff register is `GET ""` and needs STUDENT_READ. Students and parents hold
no such permission, so they read `"/mine"` and the guardian route in people.py
instead: both resolve the subject from the token rather than trusting a query
string, and both show only what has actually been issued.

What a certificate *looks like* is not decided here (master spec §22–26). Issuing
one issues a document through ``app.doc_issue`` against the school's own
template, so editing the bonafide certificate in Settings → Document Templates
changes what this register hands out. Before that, this screen's wording and
letterhead were built in the browser — including a placeholder telephone number
that printed on every certificate of every school.
"""

from __future__ import annotations

from datetime import UTC, datetime
from datetime import date as date_cls

from fastapi import APIRouter, Depends, Query, status
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import String, cast, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import doc_issue
from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.attendance import student_totals
from app.api.routes.numbering import active_session_code
from app.api.serialize import orm_to_dict as _ser
from app.models import Certificate, IssuedDocument, Student
from app.repositories import CertificateRepository
from app.school_clock import school_now
from app.schemas import (
    CertificateAttendance,
    CertificateCreate,
    CertificateOut,
    CertificateSummary,
    CertificateUpdate,
    CertTypeCount,
    DocumentRevokeIn,
    IssuedDocumentOut,
)

router = APIRouter(prefix="/api/erp/certificates", tags=["certificates"])

_view = require(Permission.STUDENT_READ)
_create = require(Permission.STUDENT_WRITE)
_edit = require(Permission.STUDENT_WRITE)

CERT_TYPES = [
    "bonafide", "transfer", "character", "study", "fee", "conduct", "migration",
    "provisional", "attendance", "experience", "salary", "insurance",
]
_LIVE = ("issued", "verified")  # certificates that count as issued

# The document type each certificate kind is rendered from. The four that have no
# template of their own (a provisional certificate, an experience or salary
# letter, an insurance letter) print from the generic custom certificate, which a
# school edits like any other — rather than from nothing, which is what they had.
_DOC_TYPE: dict[str, str] = {
    "bonafide": "bonafide",
    "transfer": "transfer",
    "character": "character",
    "study": "study",
    "fee": "fee_certificate",
    "conduct": "conduct",
    "migration": "migration",
    "attendance": "attendance",
    "provisional": "custom_certificate",
    "experience": "custom_certificate",
    "salary": "custom_certificate",
    "insurance": "custom_certificate",
}


# What a certificate printed from the generic template is called on its face -
# the register's own name for the kind (certificates/page.tsx TYPE_LABEL).
_OWN_HEADING: dict[str, str] = {
    "provisional": "Provisional Certificate",
    "experience": "Experience Certificate",
    "salary": "Salary Certificate",
    "insurance": "Insurance Certificate",
}


def doc_type_for(cert_type: str) -> str:
    return _DOC_TYPE.get(cert_type, "custom_certificate")


def _attendance_data(figures: CertificateAttendance | None) -> dict:
    """The `attendance.*` variables for an Attendance Certificate.

    Nothing resolved these for a certificate, so the default template's body
    printed "attended school on  of  working days ... an attendance of %"
    however carefully the office filled the form in (CERT-028). With a period
    they are the register's (register_figures, Principal BUG-022); without one,
    the clerk's own count for a time not kept in Skolar.

    The percentage is worked out only when it was left blank and both counts are
    there - a typed one is printed exactly as typed, minus a "%" the template
    already supplies.
    """
    if figures is None:
        return {}
    present, total = figures.present, figures.total
    percentage = (figures.percentage or "").strip().rstrip("%").strip()
    if not percentage and present is not None and total:
        percentage = f"{present / total * 100:.2f}"
    out = {
        "present": "" if present is None else str(present),
        "total": "" if total is None else str(total),
        "percentage": percentage,
    }
    if figures.start and figures.end:
        out["from"] = figures.start.strftime("%d %b %Y")
        out["to"] = figures.end.strftime("%d %b %Y")
    return out


async def register_figures(
    db: AsyncSession, student_id: str | None, figures: CertificateAttendance | None,
) -> CertificateAttendance | None:
    """The attendance to certify: the register's counts when a period is given.

    A certificate for a chosen student over a period states what the register
    holds, so the working days and days present are counted here and anything
    typed alongside is ignored (Principal BUG-022). Without a period the figures
    stay as sent.
    """
    if figures is None or not figures.from_register:
        return figures
    if not student_id:
        raise ValidationError("Choose the student whose attendance the certificate is for.")
    totals = await student_totals(db, student_id, figures.start, figures.end)
    if not totals["working_days"]:
        raise ValidationError(
            "No attendance is marked for this student in that period. Choose the period "
            "the register covers, or enter the counts by hand."
        )
    return CertificateAttendance(
        present=totals["present"], total=totals["working_days"], start=figures.start, end=figures.end,
    )


#: The certificates that say the child has left the school.
LEAVING_TYPES = {"transfer", "migration"}


def shown_to_family(status: str, cert_type: str, student_status: str | None, document_revoked: bool) -> bool:
    """Whether a student or parent should see this certificate (Parent BUG-110).

    Only what the school has handed over and still stands: a revoked one is
    withdrawn, and a transfer or migration certificate for a child who is still
    studying here cannot be true (one issued before that rule existed was still
    listed to the family)."""
    if status not in _LIVE or document_revoked:
        return False
    return not (cert_type in LEAVING_TYPES and (student_status or "active") == "active")


def leaving_problem(cert_type: str, student_status: str | None, transfer) -> str | None:
    """Why a transfer / migration certificate cannot be issued now (Parent BUG-110).

    It says the child has left, so the child must be marked as left first, and
    it states why."""
    if cert_type not in LEAVING_TYPES:
        return None
    if student_status is None:
        return "Choose the student this certificate is for."
    if (student_status or "active") == "active":
        return ("This student is still studying here. Mark them as left first (Students: set the status to "
                "Transferred or Inactive), then issue the certificate.")
    if transfer is None or not str(getattr(transfer, "reason", "") or "").strip():
        return "Give the reason for leaving; the certificate states it."
    return None


async def _leaving_facts(db: AsyncSession, cert_type: str, student_id: str | None, transfer) -> dict | None:
    """For a transfer / migration certificate: refuse it while the child is
    still studying or without a reason, else the facts it prints."""
    if cert_type not in LEAVING_TYPES:
        return None
    status = None
    if student_id:
        status = (await db.execute(text("SELECT status FROM students WHERE id = CAST(:s AS uuid)"), {"s": student_id})).scalar()
    why = leaving_problem(cert_type, status, transfer)
    if why:
        raise AppError(why)
    return await transfer_facts(db, student_id, transfer)


async def transfer_facts(db: AsyncSession, student_id, transfer) -> dict:
    """The leaving details a TC prints (Parent BUG-112): last date, reason,
    conduct, whether the fees are clear, the last class passed, and whether the
    child qualified for promotion to a higher class."""
    left = (await db.execute(text(
        "SELECT max(left_on) FROM student_enrollments WHERE student_id = :s"), {"s": str(student_id)})).scalar()
    passed = (await db.execute(text(
        "SELECT c.name FROM student_enrollments e JOIN classes c ON c.id = e.class_id "
        "LEFT JOIN academic_years ay ON ay.id = e.academic_year_id "
        "WHERE e.student_id = :s AND e.status IN ('promoted','completed') "
        "ORDER BY ay.start_date DESC NULLS LAST, e.enrolled_on DESC NULLS LAST LIMIT 1"), {"s": str(student_id)})).scalar()
    due = (await db.execute(text(
        "SELECT COALESCE(SUM(GREATEST(amount - amount_paid, 0)), 0) FROM invoices "
        "WHERE student_id = :s AND status NOT IN ('paid','cancelled')"), {"s": str(student_id)})).scalar() or 0
    last = (transfer.last_date if transfer and transfer.last_date else left)
    qualified = (getattr(transfer, "qualified", None) or "") if transfer else ""
    if qualified == "Yes":
        # Qualified for a higher class means the class they leave from was
        # passed: that is the last class passed, not the year before's
        # promotion on record (Parent BUG-112).
        studied = (await db.execute(text(
            "SELECT c.name FROM student_enrollments e JOIN classes c ON c.id = e.class_id "
            "LEFT JOIN academic_years ay ON ay.id = e.academic_year_id WHERE e.student_id = :s "
            "ORDER BY e.is_current DESC, ay.start_date DESC NULLS LAST, e.enrolled_on DESC NULLS LAST LIMIT 1"),
            {"s": str(student_id)})).scalar()
        passed = studied or passed
    return {
        "last_date": last.strftime("%d %b %Y") if last else "",
        "reason": (transfer.reason.strip() if transfer else ""),
        "conduct": (transfer.conduct or "Good") if transfer else "Good",
        "dues_cleared": "Yes" if float(due) <= 0 else f"No: Rs {float(due):,.2f} due",
        "last_class_passed": passed or "",
        "qualified": qualified,
    }


def certificate_data(
    cert: Certificate, *, issued_by: str, attendance: CertificateAttendance | None = None,
    transfer: dict | None = None,
) -> dict:
    """What the resolver cannot know about a certificate (§50): which register
    entry it is, who approved it, and - on an Attendance Certificate - the
    attendance the office typed. The template never works these out."""
    data = {
        "certificate": {
            "number": cert.certificate_no,
            "kind": cert.cert_type,
            "class_section": cert.class_section or "",
        },
        "transfer": (transfer or {"conduct": "Good"}) if cert.cert_type in ("transfer", "character", "migration") else {},
        "document": {"issued_by": issued_by},
    }
    figures = _attendance_data(attendance)
    if figures:
        data["attendance"] = figures
    if cert.cert_type in _OWN_HEADING:
        # The four kinds that print from the generic template are headed with
        # their own name, not "Custom Certificate" (CERT-035, CERT-030).
        data["document"]["type_label"] = _OWN_HEADING[cert.cert_type]
    return data


def school_names(issued: str | None, now: str | None) -> dict:
    """The school's name as the certificate carries it, and today's.

    A certificate is a record: it keeps the name the school had when it was
    issued, and is never rewritten under a new one, so the paper in the
    family's hands, the stored copy and the QR verification page all agree.
    When the school has since been renamed the family is told so beside the
    copy, rather than finding a second name on it unexplained (Parent BUG-105,
    BUG-109). Verification says the same: "<issued> (now <current>)".
    """
    issued_name, current = (issued or "").strip(), (now or "").strip()
    renamed = bool(issued_name and current and issued_name.lower() != current.lower())
    return {"issued_school": issued_name or current or None,
            "current_school": current if renamed else None}


async def family_copy(db: AsyncSession, cert: Certificate) -> dict:
    """The certificate as its student or parent sees it.

    The issued document when there is one — the same stored HTML the school
    printed. A certificate issued before the builder existed has none, and a
    family member must not be the one to number it into the register, so they get
    a view copy rendered from the school's template with the register's own
    number on it; the school's first print issues the real one.
    """
    if cert.status not in _LIVE:
        raise NotFoundError("Certificate not found")
    if cert.cert_type in LEAVING_TYPES and cert.student_id is not None:
        # The list hides a TC for a child still studying here; so does a direct
        # link to it (Parent BUG-110).
        still = await db.scalar(select(Student.status).where(Student.id == cert.student_id))
        if not shown_to_family(cert.status, cert.cert_type, still, False):
            raise NotFoundError("Certificate not found")
    if cert.issued_document_id is not None:
        row = (
            await db.execute(
                select(IssuedDocument).where(IssuedDocument.id == cert.issued_document_id)
            )
        ).scalar_one_or_none()
        if row is not None:
            now = (await db.execute(text("SELECT name FROM schools WHERE id = CAST(:s AS uuid)"),
                                    {"s": str(cert.school_id)})).scalar()
            return {"html": row.rendered_html or "", "document_no": row.document_no,
                    "revoked": row.revoked_at is not None,
                    **school_names(((row.data or {}).get("school") or {}).get("name"), now)}
    doc_type = doc_type_for(cert.cert_type)
    _template, _version, parts = await doc_issue.template_parts(db, doc_type)
    context, _name = await doc_issue.resolve_context(
        db, school_id=str(cert.school_id), doc_type=doc_type, subject_type="student",
        subject_id=str(cert.student_id) if cert.student_id else None,
        extra=certificate_data(cert, issued_by=cert.approved_by or ""),
    )
    context["document"] = {
        **context["document"],
        "number": cert.certificate_no,
        "issue_date": cert.issued_date or cert.request_date,
    }
    if cert.student_id is None:
        context.setdefault("student", {})["name"] = cert.student_name
    rendered = doc_issue.render_parts(doc_type, parts, context,
                                      title=doc_issue.DOCUMENT_TYPES.get(doc_type, doc_type))
    # Rendered just now, so it carries today's name: nothing to explain.
    return {"html": rendered.html, "document_no": cert.certificate_no, "revoked": False,
            **school_names(context.get("school", {}).get("name"), None)}


async def ensure_document(
    db: AsyncSession, cert: Certificate, principal: Principal,
    *, verify_base_url: str | None = None,
    attendance: CertificateAttendance | None = None,
    transfer: dict | None = None,
) -> tuple[IssuedDocument, str]:
    """The document for this certificate, issuing it the first time it is asked for.

    A certificate issued before the builder existed has no document; so does one
    issued by an older client. Rather than leave those unprintable, the first
    print issues the document — which is also why the link column is unique: two
    clerks pressing Print at the same moment must not produce two numbered copies.
    """
    if cert.issued_document_id is not None:
        row = (
            await db.execute(
                select(IssuedDocument).where(IssuedDocument.id == cert.issued_document_id)
            )
        ).scalar_one_or_none()
        if row is not None:
            return row, row.rendered_html or ""
    if cert.status not in _LIVE:
        raise AppError(
            "This certificate has not been issued yet, so there is nothing to print. "
            "Approve it first."
        )
    row, html = await doc_issue.issue(
        db,
        principal=principal,
        school_id=str(cert.school_id),
        doc_type=doc_type_for(cert.cert_type),
        subject_type="student",
        subject_id=str(cert.student_id) if cert.student_id else None,
        subject_name=cert.student_name,
        issue_date=cert.issued_date,
        # What the resolver cannot know: which register entry this is, and the
        # wording a clerk chose when approving it (§50 — the template never works
        # anything out for itself).
        data=certificate_data(
            cert,
            issued_by=cert.approved_by or (principal.email or ""),
            # Only the issue carries these: the document is rendered once and
            # kept, so this is the single moment the typed figures can reach it.
            attendance=attendance,
            transfer=transfer,
        ),
        verify_base_url=verify_base_url,
        # The register entry's own number, so the printed face and the Ref No.
        # the student portal shows are the same one (CERT-006).
        number=cert.certificate_no,
    )
    cert.issued_document_id = row.id
    return row, html


async def _next_certificate_no(db: AsyncSession, school_id: str, cert_type: str) -> str:
    """The school's next certificate number, from its configured series.

    Was: read every number issued, take the largest, add one. That is not
    configurable, and nothing holds a lock between the read and the write — two
    clerks pressing Issue in the same second were handed the same number. The
    numbering engine allocates under the counter row's lock instead
    (master spec §27), and the migration carried the existing series over so the
    format and the sequence are unchanged for a school that never edits it.

    The series is the one the printed document would use, not always
    "certificate": a School Leaving Certificate is numbered in the school's
    separate transfer-certificate register. This row's number is then the only
    one the certificate gets — ensure_document prints it rather than drawing a
    second (CERT-006).
    """
    return await numbering.allocate(
        db, school_id=school_id, doc_type=doc_issue.series_for(doc_type_for(cert_type)),
        session_code=await active_session_code(db),
    )


def issue_date_of(body: CertificateCreate, *, today: date_cls) -> date_cls | None:
    """The date a certificate issued now carries (Principal BUG-125).

    Every certificate form asks for it and it is required: a certificate is a
    dated document, and one issued without a date was dated by the server
    whatever the office meant. Not in the future, and not before 1950. A request
    (pending) has none yet; it is dated when it is approved.
    """
    if body.status not in _LIVE:
        return None
    if body.issued_date is None:
        raise ValidationError("Choose the certificate's date of issue.")
    if body.issued_date > today:
        raise ValidationError("The date of issue cannot be in the future.")
    if body.issued_date.year < 1950:
        raise ValidationError("The date of issue is not a real date for a certificate.")
    return body.issued_date


@router.post("", response_model=CertificateOut, status_code=status.HTTP_201_CREATED)
async def create_certificate(
    body: CertificateCreate,
    principal: Principal = Depends(_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CertificateOut:
    today = date_cls.today()
    issued = body.status in _LIVE
    # On the school's clock: just after midnight in India the server's UTC
    # date is still yesterday, and today's date would read as the future.
    issued_on = issue_date_of(body, today=max(today, school_now().date()))
    school_id = active_school_id(principal)
    # A TC says the child has left: they must be marked as left, and it says why (BUG-110, BUG-112).
    transfer = await _leaving_facts(db, body.cert_type, body.student_id, body.transfer) if issued else None
    attendance = await register_figures(db, body.student_id, body.attendance) if issued else body.attendance
    row = await CertificateRepository(db).create(
        school_id=school_id,
        certificate_no=await _next_certificate_no(db, school_id, body.cert_type),
        student_id=body.student_id,
        student_name=body.student_name,
        adm_no=body.adm_no,
        class_section=body.class_section,
        cert_type=body.cert_type,
        request_date=today,
        issued_date=issued_on,
        status=body.status,
        approved_by=body.approved_by or ("Principal" if issued else None),
    )
    if issued:
        # Render it now, from the school's template, so the register and the print
        # are one thing. A certificate that is still a request gets its document
        # when it is approved.
        await ensure_document(
            db, row, principal, verify_base_url=body.verify_base_url,
            attendance=attendance, transfer=transfer,
        )
    # Read the row back BEFORE committing. Linking the rendered document updates
    # the certificate, and the database stamps updated_at on that update, which
    # leaves the attribute to be reloaded; get_tenant_db yields the session inside
    # a transaction context, so after commit() that reload raised InvalidRequestError
    # — the certificate was saved but the request answered 500, and a retry made a
    # second one.
    await db.flush()
    await db.refresh(row)
    out = CertificateOut.model_validate(_ser(row))
    await db.commit()
    return out


@router.get("/summary", response_model=CertificateSummary)
async def summary(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CertificateSummary:
    status_counts = {
        s: n for s, n in (await db.execute(
            select(Certificate.status, func.count()).group_by(Certificate.status)
        )).all()
    }
    type_counts = {
        t: n for t, n in (await db.execute(
            select(Certificate.cert_type, func.count()).group_by(Certificate.cert_type)
        )).all()
    }
    verified = status_counts.get("verified", 0)
    return CertificateSummary(
        issued=status_counts.get("issued", 0) + verified,
        pending=status_counts.get("pending", 0),
        transfer=type_counts.get("transfer", 0),
        verification=verified,
        verified=verified,
        rejected=status_counts.get("rejected", 0),
        total=sum(status_counts.values()),
        types=[CertTypeCount(cert_type=t, value=type_counts.get(t, 0)) for t in CERT_TYPES],
    )


# Only what a school has actually handed over: a draft or a rejected request is
# staff working state, not something the family should see on their page.
_ISSUED = ("issued", "verified")


async def _certificates_for(db: AsyncSession, student_id) -> list[CertificateOut]:
    rows = (await db.execute(
        select(Certificate, IssuedDocument.revoked_at, Student.status)
        .outerjoin(IssuedDocument, IssuedDocument.id == Certificate.issued_document_id)
        .outerjoin(Student, Student.id == Certificate.student_id)
        .where(Certificate.student_id == student_id, Certificate.status.in_(_ISSUED))
        .order_by(Certificate.issued_date.desc().nulls_last(), Certificate.request_date.desc())
    )).all()
    return [CertificateOut.model_validate(_ser(c)) for c, revoked_at, student_status in rows
            if shown_to_family(c.status, c.cert_type, student_status, revoked_at is not None)]


@router.get("/mine", response_model=list[CertificateOut])
async def my_certificates(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[CertificateOut]:
    """The logged-in student's own certificates.

    The student portal used to call the staff register, which requires
    STUDENT_READ — so the page answered 403 for every student who opened it.
    """
    if principal.user_id is None:
        raise ForbiddenError("No student record is linked to this account.")
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1)
    )).scalar_one_or_none()
    if student is None:
        raise ForbiddenError("No student record is linked to this account.")
    return await _certificates_for(db, student.id)


@router.get("/mine/{certificate_id}/document")
async def my_certificate_document(
    certificate_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The logged-in student's own certificate, rendered from the school's template."""
    if principal.user_id is None:
        raise ForbiddenError("No student record is linked to this account.")
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1)
    )).scalar_one_or_none()
    if student is None:
        raise ForbiddenError("No student record is linked to this account.")
    cert = await CertificateRepository(db).get(certificate_id)
    # Somebody else's certificate is "not found", not "forbidden": the answer must
    # not confirm that the id exists.
    if cert is None or cert.student_id != student.id:
        raise NotFoundError("Certificate not found")
    return await family_copy(db, cert)


@router.get("", response_model=Page[CertificateOut])
async def list_certificates(
    pg: PaginationParams = Depends(),
    cert_type: str | None = Query(None),
    status_filter: str | None = Query(None, alias="status"),
    class_section: str | None = Query(None),
    q: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[CertificateOut]:
    stmt = select(Certificate)
    if cert_type:
        stmt = stmt.where(Certificate.cert_type == cert_type)
    if status_filter:
        stmt = stmt.where(Certificate.status == status_filter)
    if class_section:
        stmt = stmt.where(Certificate.class_section == class_section)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(
            func.lower(Certificate.student_name).like(like),
            func.lower(cast(Certificate.adm_no, String)).like(like),
            func.lower(Certificate.certificate_no).like(like),
        ))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list((await db.execute(
        stmt.order_by(Certificate.request_date.desc(), Certificate.created_at.desc())
        .limit(pg.limit).offset(pg.offset)
    )).scalars())
    return Page.create(
        [CertificateOut.model_validate(_ser(r)) for r in rows],
        total=int(total or 0),
        params=pg,
    )


@router.patch("/{certificate_id}", response_model=CertificateOut)
async def update_certificate(
    certificate_id: str,
    body: CertificateUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CertificateOut:
    repo = CertificateRepository(db)
    row = await repo.get(certificate_id)
    if row is None:
        raise NotFoundError("Certificate not found")
    if row.status == "revoked":
        # Its document is stamped revoked and the QR code says so; flipping the
        # status back would reissue a withdrawn paper without anyone noticing.
        raise ValidationError("This certificate was revoked. Issue a new one instead.")
    changes = body.model_dump(exclude_unset=True)
    # Not a column of the certificate: it only tells the renderer where the
    # verify link should point when this approval issues the document.
    verify_base_url = changes.pop("verify_base_url", None)
    transfer_in = body.transfer
    changes.pop("transfer", None)
    transfer = None
    # Approving a TC request: the same leaving rule as issuing one (BUG-110, BUG-112).
    if changes.get("status") in _LIVE and row.issued_document_id is None:
        transfer = await _leaving_facts(db, row.cert_type, str(row.student_id) if row.student_id else None, transfer_in)
    # Stamp the issue date when a certificate becomes live.
    if changes.get("status") in _LIVE and row.issued_date is None:
        changes["issued_date"] = date_cls.today()
    await repo.update(row, **changes)
    if row.status in _LIVE:
        await ensure_document(db, row, principal, verify_base_url=verify_base_url, transfer=transfer)
    # Read back before committing, as in create_certificate: the document link's
    # update leaves updated_at to be reloaded, which fails once commit() has closed
    # the transaction (approving a request answered 500 though it was saved).
    await db.flush()
    await db.refresh(row)
    out = CertificateOut.model_validate(_ser(row))
    await db.commit()
    return out


@router.post("/{certificate_id}/revoke", response_model=CertificateOut)
async def revoke_certificate(
    certificate_id: str,
    body: DocumentRevokeIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CertificateOut:
    """Withdraw an issued certificate (Parent BUG-110).

    The register row is kept and marked revoked, so it leaves the student's and
    parent's lists, and its stored document is stamped revoked, so the QR code
    on a copy already handed out answers "revoked" rather than "valid". The
    document endpoint alone did the second half, and nothing in the portal
    called it.
    """
    row = await CertificateRepository(db).get(certificate_id)
    if row is None:
        raise NotFoundError("Certificate not found")
    if row.status not in _LIVE:
        raise ValidationError("Only an issued certificate can be revoked.")
    if row.issued_document_id is not None:
        doc = (await db.execute(
            select(IssuedDocument).where(IssuedDocument.id == row.issued_document_id)
        )).scalar_one_or_none()
        if doc is not None and doc.revoked_at is None:
            doc.revoked_at = datetime.now(UTC)
            doc.revoke_reason = body.reason
    row.status = "revoked"
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action="certificate.revoke", entity_type="certificate", entity_id=row.id,
        summary=f"{row.cert_type} certificate {row.certificate_no} revoked: {body.reason}",
    )
    # Read back before committing, as in update_certificate.
    await db.flush()
    await db.refresh(row)
    out = CertificateOut.model_validate(_ser(row))
    await db.commit()
    return out


@router.get("/{certificate_id}/document", response_model=IssuedDocumentOut)
async def certificate_document(
    certificate_id: str,
    # Where the QR code should land — the portal's own /verify page, which the
    # browser knows and the backend does not.
    verify_base_url: str | None = Query(None, max_length=300),
    principal: Principal = Depends(_create),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> IssuedDocumentOut:
    """The printable certificate, rendered from the school's own template.

    A reprint returns the stored HTML rather than re-rendering against today's
    template, which is §26: the copy handed over in 2031 has to match the one
    signed in 2026. Needs STUDENT_WRITE because the first print of an older
    certificate issues its document.
    """
    cert = await CertificateRepository(db).get(certificate_id)
    if cert is None:
        raise NotFoundError("Certificate not found")
    row, html = await ensure_document(db, cert, principal, verify_base_url=verify_base_url)
    out = doc_issue.issued_out(row, html=html or row.rendered_html)
    await db.commit()
    return out
