"""Settings → Numbering: a school's document number formats.

Master spec §27. Every numbered series a school issues — invoices, receipts,
refunds, admission numbers, certificates, transfer certificates, report cards,
salary slips — is one row here, and the number itself is allocated by
``skolar_common.numbering.allocate`` under that row's lock.

The preview is computed by the same pure function that formats a real number, so
what Settings shows is what the next document will carry. Editing a rule never
edits a number already issued: the documents that have gone out keep the format
they were issued with, which is the point of §26.
"""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from skolar_common import numbering
from skolar_common.exceptions import AppError, NotFoundError
from skolar_common.numbering import DOC_TYPES, RESET_RULES, NumberingRule
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import admission_numbers
from app.api.deps import active_school_id, get_tenant_db, require
from app.models import AcademicYear
from app.schemas import NumberingRuleOut, NumberingRuleUpdate

router = APIRouter(prefix="/api/erp/numbering", tags=["numbering"])

_read = require(Permission.ERP_READ)
_manage = require(Permission.ERP_MANAGE)


async def active_session_code(db: AsyncSession) -> str | None:
    """The school's current session name, for rules that carry the session.

    ``AcademicYear.name`` is what a school types ("2026-27"). Deliberately not
    ``code``, which on this model is the batch code ("09") and would put a
    meaningless two digits in the middle of every invoice number.
    """
    row = (
        await db.execute(
            select(AcademicYear)
            .where(AcademicYear.is_current.is_(True))
            .order_by(AcademicYear.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    return None if row is None else (row.name or None)


async def _seed_admission(db: AsyncSession, principal: Principal) -> None:
    """Admission numbers continue the series a school kept on Admission Settings
    (see app/admission_numbers). Created on first sight here too, so this screen
    shows the series the next admission will really use, not the default."""
    if principal.school_id is None:
        return
    # Kept by the request's transaction (session.begin commits on the way out).
    await admission_numbers.ensure_rule(db, principal.school_id)


def _as_rule(doc_type: str, row: NumberingRule | None) -> dict:
    """The rule as the pure formatter wants it — the school's, or the default."""
    if row is None:
        return numbering.default_rule(doc_type)
    return {
        "doc_type": doc_type,
        "prefix": row.prefix, "suffix": row.suffix, "separator": row.separator,
        "include_year": row.include_year, "include_session": row.include_session,
        "include_campus": row.include_campus, "padding": row.padding,
        "next_seq": row.next_seq, "reset_rule": row.reset_rule,
        "period_key": row.period_key, "active": row.active,
    }


def _next_seq(rule: dict, session_code: str | None) -> int:
    """The sequence the next allocation would use — 1 when the period has rolled
    over since the last one, which is how a reset happens without a nightly job."""
    today = date.today()
    if numbering.period_key(str(rule.get("reset_rule")), on=today,
                            session_code=session_code) != (rule.get("period_key") or ""):
        return 1
    return int(rule.get("next_seq") or 1)


def _out(doc_type: str, label: str, row: NumberingRule | None, preview: str) -> NumberingRuleOut:
    rule = _as_rule(doc_type, row)
    return NumberingRuleOut(
        doc_type=doc_type,
        label=label,
        configured=row is not None,
        prefix=str(rule["prefix"]),
        suffix=str(rule["suffix"]),
        separator=str(rule["separator"]),
        include_year=bool(rule["include_year"]),
        include_session=bool(rule["include_session"]),
        include_campus=bool(rule["include_campus"]),
        padding=int(rule["padding"]),
        next_seq=int(rule["next_seq"]),
        reset_rule=str(rule["reset_rule"]),
        active=bool(rule.get("active", True)),
        preview=preview,
    )


@router.get("", response_model=list[NumberingRuleOut])
async def list_rules(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[NumberingRuleOut]:
    """Every series, configured or not, each with the number it would issue next."""
    await _seed_admission(db, principal)
    rows = {r.doc_type: r for r in (await db.execute(select(NumberingRule))).scalars()}
    session_code = await active_session_code(db)
    out: list[NumberingRuleOut] = []
    for d in DOC_TYPES:
        rule = _as_rule(d.key, rows.get(d.key))
        preview = numbering.format_number(rule, _next_seq(rule, session_code),
                                          session_code=session_code)
        out.append(_out(d.key, d.label, rows.get(d.key), preview))
    return out


@router.put("/{doc_type}", response_model=NumberingRuleOut)
async def put_rule(
    doc_type: str,
    body: NumberingRuleUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> NumberingRuleOut:
    """Configure one series. Creates the rule the first time it is edited."""
    d = next((x for x in DOC_TYPES if x.key == doc_type), None)
    if d is None:
        raise NotFoundError(f"There is no numbered series called '{doc_type}'")
    if body.reset_rule not in RESET_RULES:
        raise AppError(f"Reset must be one of: {', '.join(RESET_RULES)}")

    if doc_type == admission_numbers.DOC_TYPE:
        await _seed_admission(db, principal)
    row = (
        await db.execute(select(NumberingRule).where(NumberingRule.doc_type == doc_type))
    ).scalar_one_or_none()
    if row is None:
        row = NumberingRule(school_id=active_school_id(principal), **numbering.default_rule(doc_type))
        db.add(row)

    row.prefix = body.prefix
    row.suffix = body.suffix
    row.separator = body.separator
    row.include_year = body.include_year
    row.include_session = body.include_session
    row.include_campus = body.include_campus
    row.padding = body.padding
    row.reset_rule = body.reset_rule
    row.active = body.active
    if body.next_seq is not None:
        # Moving the counter is how a school carries a series over from the ERP it
        # is leaving. Backwards is refused: it would re-issue numbers that are
        # already on documents a parent is holding.
        if body.next_seq < row.next_seq:
            raise AppError(
                f"The next number can only move forward. This series is at "
                f"{row.next_seq}; numbers below that are already issued."
            )
        row.next_seq = body.next_seq
    row.updated_by = principal.user_id
    await db.flush()
    session_code = await active_session_code(db)
    preview = await numbering.peek(
        db, school_id=active_school_id(principal), doc_type=doc_type, session_code=session_code
    )
    out = _out(doc_type, d.label, row, preview)
    await db.commit()
    return out


@router.get("/{doc_type}/preview")
async def preview_rule(
    doc_type: str,
    count: int = Query(3, ge=1, le=10),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The next few numbers this series would issue, without consuming any."""
    d = next((x for x in DOC_TYPES if x.key == doc_type), None)
    if d is None:
        raise NotFoundError(f"There is no numbered series called '{doc_type}'")
    if doc_type == admission_numbers.DOC_TYPE:
        await _seed_admission(db, principal)
    row = (
        await db.execute(select(NumberingRule).where(NumberingRule.doc_type == doc_type))
    ).scalar_one_or_none()
    session_code = await active_session_code(db)
    rule = _as_rule(doc_type, row)
    start = _next_seq(rule, session_code)
    return {
        "doc_type": doc_type,
        "label": d.label,
        "session_code": session_code,
        "numbers": [
            numbering.format_number(rule, start + i, session_code=session_code)
            for i in range(count)
        ],
    }
