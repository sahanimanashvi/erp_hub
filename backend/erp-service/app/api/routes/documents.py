"""Settings → Document Templates, and the documents issued from them.

Master spec §23–26, §40–41, §50–51. A school edits its own certificate, invoice,
receipt, report-card and salary-slip layouts here; nothing about a document's
wording or paper needs a developer.

Four things this module is careful about, each because the spec is explicit:

* **§26 — versions.** A version that has issued a document is never edited.
  Saving makes the next version. The issued document keeps the version id *and*
  the resolved data, so a transfer certificate reprinted in 2031 comes out as it
  was signed in 2026.
* **§50 — no business logic in templates.** The resolver passes
  ``invoice.balance`` in, already computed by the fee service. A template that
  could work out a balance would be a second fee engine maintained by whoever last
  edited a certificate.
* **§24 — a controlled variable schema.** Anything a template asks for that is not
  in ``skolar_common.doc_variables`` is reported back to the editor, so a school
  learns about a misspelling before a parent does.
* **§51 — document security.** Every issued document carries its number, issuer,
  timestamp, template version and a random verification token. Revoking is a
  state, not a delete: a certificate already in circulation has to be answerable.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.doc_render import render
from skolar_common.doc_variables import DOCUMENT_TYPES, sample_context, variables_for
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_student_in_scope, is_teacher, my_section_ids
from sqlalchemy import false as sa_false
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import doc_defaults, doc_issue
from app.api.deps import (
    active_school_id,
    get_public_db,
    get_tenant_db,
    require,
)
from app.doc_issue import issued_out, render_parts
from app.models import (
    DocumentTemplate,
    DocumentTemplateVersion,
    IssuedDocument,
    Student,
)
from app.schemas import (
    DocumentIssueIn,
    DocumentRevokeIn,
    DocumentTemplateCreate,
    DocumentTemplateOut,
    DocumentVersionIn,
    DocumentVersionOut,
    IssuedDocumentOut,
    MessageOut,
    RenderPreviewIn,
    RenderPreviewOut,
)

router = APIRouter(prefix="/api/erp", tags=["documents"])

_read = require(Permission.ERP_READ)
_manage = require(Permission.ERP_MANAGE)
# Issuing a document is about a student's record, not about school configuration —
# the front office issues certificates and does not edit templates.
_issue = require(Permission.STUDENT_WRITE)

# ============================================================================
# Templates
# ============================================================================
def _template_out(row: DocumentTemplate, *, versions: int = 0) -> DocumentTemplateOut:
    return DocumentTemplateOut(
        id=str(row.id), doc_type=row.doc_type,
        type_label=DOCUMENT_TYPES.get(row.doc_type, row.doc_type),
        name=row.name, description=row.description, is_default=row.is_default,
        is_active=row.is_active, current_version=row.current_version, versions=versions,
    )


def _version_out(row: DocumentTemplateVersion, *, issued: int = 0) -> DocumentVersionOut:
    return DocumentVersionOut(
        id=str(row.id), template_id=str(row.template_id), version=row.version,
        page_size=row.page_size, orientation=row.orientation,
        margins=dict(row.margins or {}), header=row.header, body=row.body,
        footer=row.footer, watermark=row.watermark, styles=row.styles,
        variables=list(row.variables or []), notes=row.notes,
        issued_count=issued, created_at=row.created_at,
    )


@router.get("/document-types")
async def list_document_types(_: Principal = Depends(_read)) -> dict:
    """The documents a school can hold a template for, and each one's variables."""
    return {
        "types": [
            {
                "key": key,
                "label": label,
                "has_builtin_default": doc_defaults.has_default(key),
                "numbering_series": doc_issue.series_for(key),
            }
            for key, label in DOCUMENT_TYPES.items()
        ]
    }


@router.get("/document-types/{doc_type}/variables")
async def list_variables(doc_type: str, _: Principal = Depends(_read)) -> dict:
    """The variable picker's contents for one document type (§24's schema)."""
    if doc_type not in DOCUMENT_TYPES:
        raise NotFoundError(f"There is no document type called '{doc_type}'")
    return {
        "doc_type": doc_type,
        "label": DOCUMENT_TYPES[doc_type],
        "variables": [
            {"path": v.path, "label": v.label, "example": v.example, "repeated": v.repeated}
            for v in variables_for(doc_type)
        ],
    }


@router.get("/document-templates", response_model=list[DocumentTemplateOut])
async def list_templates(
    doc_type: str | None = None,
    include_inactive: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[DocumentTemplateOut]:
    stmt = select(DocumentTemplate)
    if doc_type:
        stmt = stmt.where(DocumentTemplate.doc_type == doc_type)
    if not include_inactive:
        stmt = stmt.where(DocumentTemplate.is_active.is_(True))
    rows = list(
        (await db.execute(stmt.order_by(DocumentTemplate.doc_type, DocumentTemplate.name))).scalars()
    )
    counts = dict(
        (
            await db.execute(
                select(DocumentTemplateVersion.template_id, func.count())
                .group_by(DocumentTemplateVersion.template_id)
            )
        ).all()
    )
    return [_template_out(r, versions=int(counts.get(r.id, 0))) for r in rows]


@router.post("/document-templates", response_model=DocumentTemplateOut,
             status_code=status.HTTP_201_CREATED)
async def create_template(
    body: DocumentTemplateCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> DocumentTemplateOut:
    """Start a template, optionally from the built-in default for its type.

    Starting from the default is the common case and the reason it exists: a school
    that has to write a bonafide certificate from an empty box will not, and the
    document builder becomes the dead UI §65 forbids.
    """
    if body.doc_type not in DOCUMENT_TYPES:
        raise NotFoundError(f"There is no document type called '{body.doc_type}'")
    clash = (
        await db.execute(
            select(DocumentTemplate).where(
                DocumentTemplate.doc_type == body.doc_type, DocumentTemplate.name == body.name
            )
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(
            f'This school already has a {DOCUMENT_TYPES[body.doc_type]} template '
            f'called "{body.name}"'
        )
    school_id = active_school_id(principal)
    existing_default = (
        await db.execute(
            select(DocumentTemplate).where(
                DocumentTemplate.doc_type == body.doc_type,
                DocumentTemplate.is_default.is_(True),
            )
        )
    ).scalar_one_or_none()

    row = DocumentTemplate(
        school_id=school_id, doc_type=body.doc_type, name=body.name,
        description=body.description,
        # The first template of a type is the default whether or not the caller
        # asked: a type with templates but no default cannot issue anything.
        is_default=body.is_default or existing_default is None,
        is_active=True, current_version=1, created_by=principal.user_id,
    )
    if row.is_default and existing_default is not None:
        existing_default.is_default = False
    db.add(row)
    await db.flush()

    source = doc_defaults.default_template(body.doc_type) if body.start_from_default else {
        "page_size": "A4", "orientation": "portrait",
        "margins": {"top": 20, "right": 18, "bottom": 20, "left": 18},
        "header": "", "body": "", "footer": "", "watermark": "", "styles": "",
    }
    version = DocumentTemplateVersion(
        school_id=school_id, template_id=row.id, version=1,
        variables=_paths_used(body.doc_type, source), notes="Created", **source,
        created_by=principal.user_id,
    )
    db.add(version)
    await db.flush()
    out = _template_out(row, versions=1)
    await db.commit()
    return out


def _paths_used(doc_type: str, parts: dict) -> list[str]:
    """Which variables a template version refers to, recorded when it is saved."""
    combined = "\n".join(str(parts.get(k) or "") for k in ("header", "body", "footer"))
    return render(combined, sample_context(doc_type)).used


@router.patch("/document-templates/{template_id}", response_model=DocumentTemplateOut)
async def update_template(
    template_id: str,
    body: DocumentTemplateCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> DocumentTemplateOut:
    """Rename a template, or make it the default for its type.

    The layout is a version, not a property of the template, so it is not editable
    here — see ``POST /document-templates/{id}/versions``.
    """
    row = (
        await db.execute(select(DocumentTemplate).where(DocumentTemplate.id == template_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That template no longer exists")
    row.name = body.name
    row.description = body.description
    if body.is_default and not row.is_default:
        current = (
            await db.execute(
                select(DocumentTemplate).where(
                    DocumentTemplate.doc_type == row.doc_type,
                    DocumentTemplate.is_default.is_(True),
                )
            )
        ).scalar_one_or_none()
        if current is not None:
            current.is_default = False
        # Flushed before the new default is set: the partial unique index allows one
        # per type, and setting the new one first would collide with the old.
        await db.flush()
        row.is_default = True
    await db.flush()
    out = _template_out(row)
    await db.commit()
    return out


@router.delete("/document-templates/{template_id}", response_model=MessageOut)
async def delete_template(
    template_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Switch a template off, or remove it if it never issued anything.

    A template that has issued documents is never deleted: §26 requires those
    documents to keep the version they were rendered from, and a cascade would
    take it away.
    """
    row = (
        await db.execute(select(DocumentTemplate).where(DocumentTemplate.id == template_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That template no longer exists")
    issued = int(
        await db.scalar(
            select(func.count()).select_from(IssuedDocument)
            .where(IssuedDocument.template_id == row.id)
        ) or 0
    )
    if issued:
        row.is_active = False
        row.is_default = False
        await db.commit()
        return MessageOut(message=(
            f'"{row.name}" is switched off. It is kept because {issued} document(s) were '
            f"issued from it and have to stay reprintable."
        ))
    await db.delete(row)
    await db.commit()
    return MessageOut(message=f'"{row.name}" has been removed.')


# ============================================================================
# Versions (§26)
# ============================================================================
@router.get("/document-templates/{template_id}/versions",
            response_model=list[DocumentVersionOut])
async def list_versions(
    template_id: str,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[DocumentVersionOut]:
    rows = list(
        (
            await db.execute(
                select(DocumentTemplateVersion)
                .where(DocumentTemplateVersion.template_id == template_id)
                .order_by(DocumentTemplateVersion.version.desc())
            )
        ).scalars()
    )
    counts = dict(
        (
            await db.execute(
                select(IssuedDocument.template_version_id, func.count())
                .where(IssuedDocument.template_id == template_id)
                .group_by(IssuedDocument.template_version_id)
            )
        ).all()
    )
    return [_version_out(r, issued=int(counts.get(r.id, 0))) for r in rows]


@router.post("/document-templates/{template_id}/versions",
             response_model=DocumentVersionOut, status_code=status.HTTP_201_CREATED)
async def save_version(
    template_id: str,
    body: DocumentVersionIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> DocumentVersionOut:
    """Save a layout.

    Edits the current version in place while it has issued nothing, and otherwise
    writes the next one. §26: "never overwrite an issued document template without
    preserving history" — a school correcting a typo before anybody used the
    template should not accumulate versions, and a school changing its letterhead
    after issuing fifty certificates must not rewrite what those fifty say.
    """
    template = (
        await db.execute(select(DocumentTemplate).where(DocumentTemplate.id == template_id))
    ).scalar_one_or_none()
    if template is None:
        raise NotFoundError("That template no longer exists")

    latest = (
        await db.execute(
            select(DocumentTemplateVersion)
            .where(DocumentTemplateVersion.template_id == template_id)
            .order_by(DocumentTemplateVersion.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    parts = body.model_dump(exclude={"notes"})
    used = _paths_used(template.doc_type, parts)

    issued_from_latest = 0 if latest is None else int(
        await db.scalar(
            select(func.count()).select_from(IssuedDocument)
            .where(IssuedDocument.template_version_id == latest.id)
        ) or 0
    )

    if latest is not None and issued_from_latest == 0:
        for field, value in parts.items():
            setattr(latest, field, value)
        latest.variables = used
        latest.notes = body.notes
        version = latest
    else:
        version = DocumentTemplateVersion(
            school_id=active_school_id(principal), template_id=template.id,
            version=(latest.version + 1) if latest else 1,
            variables=used, notes=body.notes, **parts, created_by=principal.user_id,
        )
        db.add(version)
    await db.flush()
    template.current_version = version.version
    await record_audit(
        db, school_id=template.school_id, actor_user_id=principal.user_id,
        action="document.template.save", entity_type="document_template",
        entity_id=template.id,
        summary=f'"{template.name}" saved as version {version.version}'
                + (f" ({issued_from_latest} document(s) already issued from v{latest.version})"
                   if latest and issued_from_latest else ""),
    )
    out = _version_out(version, issued=0 if version is not latest else issued_from_latest)
    await db.commit()
    return out


# ============================================================================
# Preview (§25)
# ============================================================================
@router.post("/documents/preview", response_model=RenderPreviewOut)
async def preview(
    body: RenderPreviewIn,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RenderPreviewOut:
    """Render a layout against sample data, without issuing anything.

    Sample data, not a real student: a school designing a template should not have
    to pick a child, and a half-built template should not be able to leak one.
    """
    if body.doc_type not in DOCUMENT_TYPES:
        raise NotFoundError(f"There is no document type called '{body.doc_type}'")
    parts = body.model_dump(exclude={"doc_type", "template_id"})
    if body.template_id:
        version = (
            await db.execute(
                select(DocumentTemplateVersion)
                .where(DocumentTemplateVersion.template_id == body.template_id)
                .order_by(DocumentTemplateVersion.version.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if version is None:
            raise NotFoundError("That template has no saved layout yet")
        parts = {
            "page_size": version.page_size, "orientation": version.orientation,
            "margins": dict(version.margins or {}), "header": version.header,
            "body": version.body, "footer": version.footer,
            "watermark": version.watermark, "styles": version.styles,
        }
    elif not any((parts.get("header"), parts.get("body"), parts.get("footer"))):
        parts = doc_defaults.default_template(body.doc_type)

    context = sample_context(body.doc_type)
    # The person is a sample; the school and its session are this school's own, as
    # an issued copy prints them. A blank shows a fact the school has not filled in,
    # where a sample school's address would have looked finished.
    real, _name = await doc_issue.resolve_context(
        db, school_id=active_school_id(principal), doc_type=body.doc_type,
        subject_type="none", subject_id=None,
    )
    context["school"] = real["school"]
    if real.get("session"):
        context["session"] = real["session"]
    return render_parts(body.doc_type, parts, context, title=DOCUMENT_TYPES[body.doc_type])


# ============================================================================
# Issuing (§51)
# ============================================================================
@router.post("/documents/issue", response_model=IssuedDocumentOut,
             status_code=status.HTTP_201_CREATED)
async def issue_document(
    body: DocumentIssueIn,
    principal: Principal = Depends(_issue),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> IssuedDocumentOut:
    """Issue a real document for a real subject.

    The work is in ``app.doc_issue``, because the Certificates register and Result
    Management issue the same documents from their own screens and all three have
    to produce the identical thing.
    """
    row, html = await doc_issue.issue(
        db,
        principal=principal,
        school_id=active_school_id(principal),
        doc_type=body.doc_type,
        subject_type=body.subject_type,
        subject_id=body.subject_id,
        subject_name=body.subject_name,
        template_id=body.template_id,
        issue_date=body.issue_date,
        data=body.data,
        verify_base_url=body.verify_base_url,
    )
    out = issued_out(row, html=html)
    await db.commit()
    return out


async def _assert_may_read_issued(row: IssuedDocument, principal: Principal, db: AsyncSession) -> None:
    """Who may open one issued document; ``list_issued`` filters by the same rule.

    The register was open to every STUDENT_READ holder, every teacher and
    staff login, whoever the document was about. A document about an employee
    (experience letter, salary certificate) is HR's: HR_READ. A teacher opens
    the documents of the pupils they teach and nothing else.
    """
    if row.subject_type == "staff" and not principal.has(Permission.HR_READ):
        raise ForbiddenError("Staff documents are kept by HR.")
    if is_teacher(principal):
        if row.subject_type != "student":
            raise ForbiddenError("You can open only your own pupils' documents.")
        await assert_student_in_scope(row.subject_id, principal, db)


@router.get("/documents", response_model=Page[IssuedDocumentOut])
async def list_issued(
    pg: PaginationParams = Depends(),
    doc_type: str | None = None,
    subject_id: str | None = None,
    principal: Principal = Depends(require(Permission.STUDENT_READ)),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[IssuedDocumentOut]:
    """The document register: everything this school has issued, less what the
    caller may not open (``_assert_may_read_issued``)."""
    stmt = select(IssuedDocument)
    if not principal.has(Permission.HR_READ):
        stmt = stmt.where(IssuedDocument.subject_type != "staff")
    mine = await my_section_ids(principal, db)
    if mine is not None:
        pupils = select(Student.id).where(Student.section_id.in_(mine))
        stmt = stmt.where(
            IssuedDocument.subject_type == "student", IssuedDocument.subject_id.in_(pupils)
        ) if mine else stmt.where(sa_false())
    if doc_type:
        stmt = stmt.where(IssuedDocument.doc_type == doc_type)
    if subject_id:
        stmt = stmt.where(IssuedDocument.subject_id == subject_id)
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (
        await db.execute(
            stmt.order_by(IssuedDocument.issued_on.desc(), IssuedDocument.created_at.desc())
            .limit(pg.limit).offset(pg.offset)
        )
    ).scalars()
    return Page.create([issued_out(r) for r in rows], total=total, params=pg)


@router.get("/documents/{document_id}", response_model=IssuedDocumentOut)
async def read_issued(
    document_id: str,
    principal: Principal = Depends(require(Permission.STUDENT_READ)),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> IssuedDocumentOut:
    """One issued document, with the HTML it was issued as — the reprint.

    Returned from what was stored rather than re-rendered from today's template,
    which is the whole of §26: the reprint has to match the signed original.
    """
    row = (
        await db.execute(select(IssuedDocument).where(IssuedDocument.id == document_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That document no longer exists")
    await _assert_may_read_issued(row, principal, db)
    return issued_out(row, html=row.rendered_html)


@router.post("/documents/{document_id}/revoke", response_model=IssuedDocumentOut)
async def revoke_issued(
    document_id: str,
    body: DocumentRevokeIn,
    principal: Principal = Depends(_issue),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> IssuedDocumentOut:
    """Revoke a document. It is kept, and verification then says it was revoked.

    §49 and §51: a certificate in circulation cannot be unissued. Deleting the row
    would make a QR code on a photocopy answer "no such document", which reads as a
    system fault rather than as the truth.
    """
    row = (
        await db.execute(select(IssuedDocument).where(IssuedDocument.id == document_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That document no longer exists")
    if row.revoked_at is not None:
        raise ConflictError("That document is already revoked")
    row.revoked_at = datetime.now(UTC)
    row.revoke_reason = body.reason
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action="document.revoke", entity_type="issued_document", entity_id=row.id,
        summary=f"{row.doc_type} {row.document_no} revoked: {body.reason}",
    )
    out = issued_out(row)
    await db.commit()
    return out


def issued_under(issued_name: str | None, current_name: str | None) -> str:
    """"Faltu Public School (now Dev Public School)", or the one name when they agree."""
    issued = (issued_name or "").strip()
    current = (current_name or "").strip()
    if not issued:
        return current
    if current and current.lower() != issued.lower():
        return f"{issued} (now {current})"
    return issued


@router.get("/documents/verify/{token}")
async def verify_document(
    token: str,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> dict:
    """Public verification for the QR code on a document (§51).

    Unauthenticated on purpose — whoever is holding the certificate is the person
    who needs the answer — so it returns only what is printed on the document
    itself: which school issued it, what it is, to whom, when, and whether it still
    stands. No profile, no contact details, nothing the holder does not already
    have in their hand.
    """
    from sqlalchemy import text as _text

    row = (
        await db.execute(
            _text(
                "SELECT d.doc_type, d.document_no, d.subject_name, d.issued_on, "
                "       d.revoked_at, d.revoke_reason, s.name AS school_name, "
                "       d.data->'school'->>'name' AS issued_school "
                "  FROM issued_documents d JOIN schools s ON s.id = d.school_id "
                " WHERE d.verify_token = :t"
            ),
            {"t": token},
        )
    ).mappings().first()
    if row is None:
        return {
            "valid": False,
            "message": "No document was issued with this code. Check that the whole code "
                       "was scanned, or ask the school that issued it.",
        }
    revoked = row["revoked_at"] is not None
    # A certificate is a record: it names the school as it was called when it was
    # issued, and verification says the same, with today's name beside it when
    # the school has since been renamed (Parent BUG-105, BUG-109).
    school = issued_under(row["issued_school"], row["school_name"])
    return {
        "valid": not revoked,
        "school": school,
        "document": DOCUMENT_TYPES.get(row["doc_type"], row["doc_type"]),
        "number": row["document_no"],
        "issued_to": row["subject_name"],
        "issued_on": row["issued_on"].isoformat() if row["issued_on"] else None,
        "revoked": revoked,
        "revoked_reason": row["revoke_reason"] if revoked else None,
        "message": (
            f"Revoked by {school}: {row['revoke_reason'] or 'no reason recorded'}"
            if revoked else
            f"Issued by {school} on "
            f"{row['issued_on'].strftime('%d %b %Y') if row['issued_on'] else 'an unknown date'}."
        ),
    }
