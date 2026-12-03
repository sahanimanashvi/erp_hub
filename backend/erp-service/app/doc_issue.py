"""Issuing a document from the school's own template — the single path.

Master spec §22–26, §40–41, §50–51. This module exists because more than one
screen hands a school the same document: Settings → Document Templates previews
one, the front office issues a certificate from the Certificates register, and
Result Management prints a report card. If each of those built its own HTML, a
school that edited its transfer certificate would see the edit in one place and
not the other two — which is exactly what the ERP did before (the Certificates
screen carried its own hard-coded letterhead, complete with a placeholder phone
number, in the browser).

So: the numbering series, the template lookup, the data resolver, the renderer
and the issued-document record all live here, and every caller goes through
``issue()``.
"""

from __future__ import annotations

import secrets
from datetime import date as date_cls, datetime
from decimal import Decimal

from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.doc_render import document_html, render
from skolar_common.doc_variables import DOCUMENT_TYPES, unknown_paths
from skolar_common.exceptions import AppError, NotFoundError
from skolar_common.rbac import Principal
from sqlalchemy import select
from sqlalchemy import text as _sql
from sqlalchemy.ext.asyncio import AsyncSession

from app import doc_defaults
from app.api.routes.numbering import active_session_code
from app.models import DocumentTemplate, DocumentTemplateVersion, IssuedDocument
from app.schemas import IssuedDocumentOut, RenderPreviewOut

# The numbering series each document type draws its number from. A type with no
# entry uses the generic "document" series, so a school adding a custom
# certificate still gets a unique, configurable number.
NUMBER_SERIES: dict[str, str] = {
    "invoice": "invoice",
    "receipt": "receipt",
    "transfer": "transfer_certificate",
    "report_card": "report_card",
    "marksheet": "report_card",
    "payslip": "payslip",
    "id_card": "id_card",
}


def series_for(doc_type: str) -> str:
    if doc_type in NUMBER_SERIES:
        return NUMBER_SERIES[doc_type]
    # Every certificate shares one series, which is how schools number them: one
    # certificate register, not twelve.
    return "certificate" if doc_type in DOCUMENT_TYPES else "document"


def render_parts(doc_type: str, parts: dict, context: dict, *, title: str) -> RenderPreviewOut:
    """Render header, body and footer and gather what the template got wrong.

    The template is the school's own markup and is kept as written; every value
    substituted INTO it is data and is HTML-escaped, in all three parts. A
    student's or guardian's name can arrive from the public admission enquiry
    form, so a name like ``<img src=x onerror=...>`` must print as text — on
    this certificate and on every other document that names them. (These parts
    were rendered with ``escape=False``, which turned such a name into script in
    the office's and the family's session.) No variable carries markup: the
    resolver hands over names, numbers, dates and URLs, and a URL in an
    attribute (``src="{{school.logo_url}}"``) is exactly what attribute escaping
    is for.
    """
    header = render(parts.get("header") or "", context, escape=True)
    main = render(parts.get("body") or "", context, escape=True)
    footer = render(parts.get("footer") or "", context, escape=True)
    html_out = document_html(
        title=title, header=header.html, body=main.html, footer=footer.html,
        watermark=parts.get("watermark") or "", styles=parts.get("styles") or "",
        page_size=parts.get("page_size") or "A4",
        orientation=parts.get("orientation") or "portrait",
        margins=parts.get("margins"),
    )
    used = list(dict.fromkeys(header.used + main.used + footer.used))
    missing = list(dict.fromkeys(header.missing + main.missing + footer.missing))
    stray = list(dict.fromkeys(header.stray + main.stray + footer.stray))
    return RenderPreviewOut(
        html=html_out, used=used, missing=missing, stray=stray,
        unknown=unknown_paths(doc_type, used + missing),
    )


# ============================================================================
# The data resolver (§50) — business data in, template variables out
# ============================================================================
_SCHOOL_SQL = """
    SELECT name, slug FROM schools WHERE id = CAST(:sid AS uuid)
"""

_STUDENT_SQL = """
    SELECT s.id, s.admission_no, s.roll_no, s.first_name, s.last_name, s.gender,
           s.date_of_birth, s.profile, s.orig_admission_date, s.status,
           c.name AS class_name, sec.name AS section_name, st.name AS stream_name,
           ay.name AS session_name, ay.start_date, ay.end_date, h.name AS house_name,
           e.category AS category,
           NULLIF(TRIM(CONCAT_WS(' ', ct.first_name, ct.last_name)), '') AS class_teacher
      FROM students s
      LEFT JOIN student_enrollments e
             ON e.student_id = s.id AND e.is_current
      LEFT JOIN sections sec ON sec.id = COALESCE(e.section_id, s.section_id)
      LEFT JOIN classes c ON c.id = COALESCE(e.class_id, sec.class_id)
      LEFT JOIN streams st ON st.id = e.stream_id
      LEFT JOIN academic_years ay ON ay.id = COALESCE(e.academic_year_id, s.academic_year_id)
      LEFT JOIN houses h ON h.id = e.house_id
      LEFT JOIN staff ct ON ct.id = sec.class_teacher_id
     WHERE s.id = CAST(:id AS uuid)
"""

_GUARDIANS_SQL = """
    SELECT g.first_name, g.last_name, g.relation, g.phone, g.email, sg.is_primary
      FROM guardians g
      JOIN student_guardians sg ON sg.guardian_id = g.id
     WHERE sg.student_id = CAST(:id AS uuid)
     ORDER BY sg.is_primary DESC, g.created_at
"""


async def resolve_context(
    db: AsyncSession,
    *,
    school_id: str,
    doc_type: str,
    subject_type: str,
    subject_id: str | None,
    extra: dict | None = None,
) -> tuple[dict, str | None]:
    """Everything a template of this type may print, and the subject's name.

    §50's data resolver: it reads business data and hands over finished values. It
    never calculates anything a service already owns — a fee balance arrives
    through ``extra`` from the fee service, because a second implementation of that
    sum living in the document layer is how an invoice and a receipt come to
    disagree.
    """
    context: dict = {
        "today": date_cls.today(),
        "document": {"type_label": DOCUMENT_TYPES.get(doc_type, doc_type),
                     "issue_date": date_cls.today()},
        "session": {},
        "school": {},
    }
    school = (await db.execute(_sql(_SCHOOL_SQL), {"sid": school_id})).mappings().first()
    settings_rows = (
        await db.execute(
            # These two documents hold credentials; nothing printable lives there.
            _sql(
                "SELECT key, value FROM school_settings WHERE school_id = CAST(:sid AS uuid)"
                " AND key NOT IN ('payment_gateway_config', 'online-class-integration')"
            ),
            {"sid": school_id},
        )
    ).mappings().all()
    stored: dict = {}
    # `general` (Setup → General Settings) is the school's own profile, so it is
    # applied last and wins over a same-named key in any other document.
    for row in sorted(settings_rows, key=lambda r: r["key"] == "general"):
        value = row["value"]
        if isinstance(value, dict):
            stored.update(value)
    # The profile screen and the website builder both write into school_settings,
    # under whichever key the screen owns, so the profile block is assembled from
    # whatever those keys carried rather than from one assumed shape.
    context["school"] = {
        "name": (school or {}).get("name") or stored.get("name") or stored.get("schoolName") or "",
        "legal_name": stored.get("legal_name") or stored.get("legalName") or "",
        "address": stored.get("address") or "",
        "city": stored.get("city") or "",
        "state": stored.get("state") or "",
        "phone": stored.get("phone") or stored.get("contact_phone") or "",
        "email": stored.get("email") or stored.get("contact_email") or "",
        "website": stored.get("website") or "",
        "board": stored.get("board") or "",
        "affiliation_no": stored.get("affiliation_no") or stored.get("affiliationNo") or "",
        "registration_no": (
            stored.get("registration_no") or stored.get("registrationNo") or stored.get("regNo") or ""
        ),
        "principal_name": stored.get("principal_name") or stored.get("principalName") or "",
        "logo_url": stored.get("logo_url") or stored.get("logoUrl") or stored.get("logo") or "",
        "stamp_url": stored.get("stamp_url") or stored.get("stamp") or "",
        "signature_url": stored.get("signature_url") or stored.get("signature") or "",
    }

    subject_name: str | None = None
    if subject_type == "student" and subject_id:
        row = (await db.execute(_sql(_STUDENT_SQL), {"id": str(subject_id)})).mappings().first()
        if row is None:
            raise NotFoundError("That student no longer exists")
        profile = dict(row["profile"] or {})
        guardians = (
            await db.execute(_sql(_GUARDIANS_SQL), {"id": str(subject_id)})
        ).mappings().all()
        primary = guardians[0] if guardians else None
        father = next((g for g in guardians if (g["relation"] or "").lower() == "father"), None)
        mother = next((g for g in guardians if (g["relation"] or "").lower() == "mother"), None)
        subject_name = f"{row['first_name']} {row['last_name'] or ''}".strip()
        context["student"] = {
            "name": subject_name,
            "first_name": row["first_name"],
            "admission_no": row["admission_no"],
            "roll_no": row["roll_no"] or "",
            "dob": row["date_of_birth"],
            "gender": row["gender"] or "",
            "class": row["class_name"] or "",
            "stream": row["stream_name"] or "",
            "section": row["section_name"] or "",
            # The section's class teacher, by the section, not by whoever typed
            # a name into the template (Parent BUG-111).
            "class_teacher": row.get("class_teacher") or "",
            "house": row["house_name"] or profile.get("house") or "",
            "category": row["category"] or profile.get("category") or "",
            "address": profile.get("address") or "",
            "phone": profile.get("phone") or profile.get("contact_number") or "",
            "photo_url": profile.get("photo") or profile.get("photo_url") or "",
            "admission_date": row["orig_admission_date"],
            "blood_group": profile.get("bloodGroup") or profile.get("blood_group") or "",
            "parent_name": (
                f"{primary['first_name']} {primary['last_name'] or ''}".strip()
                if primary else (profile.get("parent") or "")
            ),
            "father_name": (
                f"{father['first_name']} {father['last_name'] or ''}".strip() if father
                else profile.get("father_name") or ""
            ),
            "mother_name": (
                f"{mother['first_name']} {mother['last_name'] or ''}".strip() if mother
                else profile.get("mother_name") or ""
            ),
            "guardian_phone": (primary["phone"] if primary else profile.get("phone")) or "",
            # A school's own student fields, so a template can print one without a
            # developer adding a variable for it.
            "custom": dict(profile.get("custom") or {}),
        }
        context["session"] = {
            "name": row["session_name"] or "",
            "start_date": row["start_date"],
            "end_date": row["end_date"],
        }
    elif subject_type == "staff" and subject_id:
        row = (
            await db.execute(
                _sql(
                    "SELECT id, employee_no, first_name, last_name, designation, profile "
                    "FROM staff WHERE id = CAST(:id AS uuid)"
                ),
                {"id": str(subject_id)},
            )
        ).mappings().first()
        if row is None:
            raise NotFoundError("That employee no longer exists")
        profile = dict(row["profile"] or {})
        subject_name = f"{row['first_name']} {row['last_name'] or ''}".strip()
        context["employee"] = {
            "name": subject_name,
            "employee_no": row["employee_no"],
            "designation": row["designation"] or "",
            "department": profile.get("department") or "",
            "joining_date": profile.get("joining_date") or profile.get("joiningDate") or "",
        }

    if not context["session"].get("name"):
        current = (
            await db.execute(
                _sql(
                    "SELECT name, start_date, end_date FROM academic_years "
                    "WHERE school_id = CAST(:sid AS uuid) AND is_current "
                    "ORDER BY start_date DESC NULLS LAST LIMIT 1"
                ),
                {"sid": school_id},
            )
        ).mappings().first()
        if current:
            context["session"] = {"name": current["name"], "start_date": current["start_date"],
                                  "end_date": current["end_date"]}

    # Anything a caller passes in — a fee balance from the payments service, an
    # exam result, the wording on a transfer certificate — merged one level deep so
    # it adds to a block rather than replacing it.
    for key, value in (extra or {}).items():
        if isinstance(value, dict) and isinstance(context.get(key), dict):
            context[key] = {**context[key], **value}
        else:
            context[key] = value
    return context, subject_name


def jsonable(value):
    """The resolved context as JSON. Dates and Decimals become the strings a
    document prints, so a reprint from ``data`` renders identically."""
    if isinstance(value, dict):
        return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [jsonable(v) for v in value]
    if isinstance(value, (date_cls, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    return value


def issued_out(row: IssuedDocument, *, html: str | None = None) -> IssuedDocumentOut:
    return IssuedDocumentOut(
        id=str(row.id), doc_type=row.doc_type,
        type_label=DOCUMENT_TYPES.get(row.doc_type, row.doc_type),
        document_no=row.document_no,
        template_id=str(row.template_id) if row.template_id else None,
        template_version=row.template_version,
        subject_type=row.subject_type,
        subject_id=str(row.subject_id) if row.subject_id else None,
        subject_name=row.subject_name,
        verify_token=row.verify_token,
        issued_by_name=row.issued_by_name,
        issued_on=row.issued_on,
        revoked=row.revoked_at is not None,
        revoke_reason=row.revoke_reason,
        html=html,
    )

async def template_parts(
    db: AsyncSession, doc_type: str, template_id: str | None = None,
) -> tuple[DocumentTemplate | None, DocumentTemplateVersion | None, dict]:
    """The layout a document of this type prints with, and where it came from.

    Named template, else the school's default for the type, else the built-in one.
    A school that has not opened the builder still gets a usable document rather
    than an error — §65's no-dead-UI rule applied to Issue.
    """
    template: DocumentTemplate | None = None
    if template_id:
        template = (
            await db.execute(select(DocumentTemplate).where(DocumentTemplate.id == template_id))
        ).scalar_one_or_none()
        if template is None:
            raise NotFoundError("That template no longer exists")
    else:
        template = (
            await db.execute(
                select(DocumentTemplate).where(
                    DocumentTemplate.doc_type == doc_type,
                    DocumentTemplate.is_active.is_(True),
                    DocumentTemplate.is_default.is_(True),
                )
            )
        ).scalar_one_or_none()

    version: DocumentTemplateVersion | None = None
    if template is not None:
        version = (
            await db.execute(
                select(DocumentTemplateVersion)
                .where(DocumentTemplateVersion.template_id == template.id)
                .order_by(DocumentTemplateVersion.version.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
    if version is not None:
        parts = {
            "page_size": version.page_size, "orientation": version.orientation,
            "margins": dict(version.margins or {}), "header": version.header,
            "body": version.body, "footer": version.footer,
            "watermark": version.watermark, "styles": version.styles,
        }
    elif doc_defaults.has_default(doc_type):
        parts = doc_defaults.default_template(doc_type)
    else:
        raise AppError(
            f"There is no template for {DOCUMENT_TYPES.get(doc_type, doc_type)} yet. "
            f"Create one in Settings → Document Templates."
        )
    return template, version, parts


async def issue(
    db: AsyncSession,
    *,
    principal: Principal,
    school_id: str,
    doc_type: str,
    subject_type: str = "student",
    subject_id: str | None = None,
    subject_name: str | None = None,
    template_id: str | None = None,
    issue_date: date_cls | None = None,
    data: dict | None = None,
    verify_base_url: str | None = None,
    number: str | None = None,
) -> tuple[IssuedDocument, str]:
    """Number it, resolve it, render it, record it. The caller commits.

    `number` is for a document whose number already exists somewhere a reader can
    see - a certificate register entry, whose Ref No. the student portal shows.
    Allocating a second one here made the printed face disagree with the register
    and drew two numbers from one series per certificate (CERT-006).

    The rendered HTML is stored alongside the resolved data. Storing both is
    deliberate: the data lets the document be re-rendered on a new template if a
    school ever wants that, and the HTML is what was actually signed.
    """
    if doc_type not in DOCUMENT_TYPES:
        raise NotFoundError(f"There is no document type called '{doc_type}'")
    template, version, parts = await template_parts(db, doc_type, template_id)

    if number is None:
        number = await numbering.allocate(
            db, school_id=school_id, doc_type=series_for(doc_type),
            session_code=await active_session_code(db),
        )
    token = secrets.token_urlsafe(32)[:43]
    context, resolved_name = await resolve_context(
        db, school_id=school_id, doc_type=doc_type,
        subject_type=subject_type, subject_id=subject_id, extra=data or {},
    )
    if resolved_name is None and subject_name and subject_type in ("student", "staff"):
        # A subject with no record behind it still has a name. A Salary or
        # Experience Certificate is issued to an employee by name, with no student
        # to resolve, so `{{student.name}}` printed blank: "This is to certify that
        # of , ..." on a certificate the register showed as QA Teacher One's
        # (CERT-035). certificates.family_copy already fills it in the same way.
        block = context.setdefault("student" if subject_type == "student" else "employee", {})
        block.setdefault("name", subject_name)
    on = issue_date or date_cls.today()
    context["document"] = {
        **context["document"],
        "number": number,
        "issue_date": on,
        "issued_by": principal.email or "",
        "verify_url": f"{verify_base_url.rstrip('/')}/{token}" if verify_base_url else "",
    }
    rendered = render_parts(doc_type, parts, context, title=DOCUMENT_TYPES[doc_type])

    row = IssuedDocument(
        school_id=school_id,
        doc_type=doc_type,
        document_no=number,
        template_id=template.id if template else None,
        template_version_id=version.id if version else None,
        template_version=version.version if version else None,
        subject_type=subject_type,
        subject_id=subject_id,
        subject_name=resolved_name or subject_name,
        data=jsonable(context),
        rendered_html=rendered.html,
        verify_token=token,
        issued_by=principal.user_id,
        issued_by_name=principal.email,
        issued_on=on,
    )
    db.add(row)
    await db.flush()
    await record_audit(
        db, school_id=school_id, actor_user_id=principal.user_id,
        action="document.issue", entity_type="issued_document", entity_id=row.id,
        summary=f"{DOCUMENT_TYPES[doc_type]} {number} issued to "
                f"{resolved_name or subject_name or 'a subject'}",
    )
    return row, rendered.html


__all__ = [
    "NUMBER_SERIES", "issue", "issued_out", "jsonable", "render_parts",
    "resolve_context", "series_for", "template_parts",
]
