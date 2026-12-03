"""Admission numbers, issued by the server from one series.

Three paths made students, and each invented the number its own way: Start
Admission computed it in the browser from ``admission_settings.nextNumber`` and
then wrote the counter back (two clerks at once got the same number, and saving
Admission Settings with a stale page pushed the counter backwards); pipeline
"Admit" reused the application number or counted ``ADM-<year>-NNN`` rows; the
app did what the browser did. Now every path asks here, and here allocates from
the numbering engine's ``admission`` series, which takes a row lock.

A school that had configured its series on Admission Settings keeps it: the
first time the engine's rule is missing it is created from that document
(prefix, separator, year, padding and the next number), so the next admission
continues the school's own sequence.
"""

from __future__ import annotations

import uuid

from skolar_common import numbering
from skolar_common.exceptions import AppError
from skolar_common.numbering import NumberingRule
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AcademicYear, Student

DOC_TYPE = "admission"


async def active_session_code(db: AsyncSession) -> str | None:
    """The current session's name — the same answer as routes/numbering's helper,
    kept here because that module imports this one."""
    row = (await db.execute(
        select(AcademicYear.name).where(AcademicYear.is_current.is_(True))
        .order_by(AcademicYear.start_date.desc()).limit(1)
    )).scalar_one_or_none()
    return row or None


def rule_from_admission_settings(value: dict) -> dict | None:
    """The engine rule an Admission Settings document describes, or None."""
    if not isinstance(value, dict) or not str(value.get("prefix") or "").strip():
        return None
    rule = numbering.default_rule(DOC_TYPE)
    try:
        padding = int(str(value.get("padding") or "4"))
    except ValueError:
        padding = 4
    try:
        next_seq = int(str(value.get("nextNumber") or "1"))
    except ValueError:
        next_seq = 1
    rule.update(
        prefix=str(value["prefix"]).strip()[:16],
        separator=str(value.get("separator") if value.get("separator") is not None else "/")[:4],
        include_year=bool(value.get("includeYear", True)),
        padding=max(1, min(padding, 12)),
        next_seq=max(1, next_seq),
        # The old counter never reset; a school mid-year must not restart at 1.
        reset_rule="never",
    )
    return rule


async def ensure_rule(db: AsyncSession, school_id) -> None:
    """Create the engine's admission rule if it has none: from Admission Settings
    when the school set a series there, else the engine's default."""
    exists = (await db.execute(
        select(NumberingRule.id).where(NumberingRule.doc_type == DOC_TYPE).limit(1)
    )).scalar_one_or_none()
    if exists is not None:
        return
    value = (await db.execute(text(
        "SELECT value FROM school_settings WHERE key = 'admission_settings' LIMIT 1"
    ))).scalar_one_or_none()
    rule = rule_from_admission_settings(value or {}) or numbering.default_rule(DOC_TYPE)
    # Two admissions saved in the same instant both find no rule; only one
    # insert may win, and the other then allocates from the winner's row.
    await db.execute(
        pg_insert(NumberingRule.__table__)
        .values(id=uuid.uuid4(), school_id=school_id, **rule)
        .on_conflict_do_nothing(index_elements=["school_id", "doc_type"])
    )


async def next_admission_no(db: AsyncSession, school_id) -> str:
    """A fresh admission number no student holds yet."""
    await ensure_rule(db, school_id)
    session_code = await active_session_code(db)
    # Numbers typed by hand (or imported) may already sit inside the series; step
    # past them rather than fail the admission on the unique constraint.
    for _ in range(200):
        candidate = await numbering.allocate(
            db, school_id=school_id, doc_type=DOC_TYPE, session_code=session_code,
        )
        taken = (await db.execute(
            select(Student.id).where(Student.admission_no == candidate).limit(1)
        )).scalar_one_or_none()
        if taken is None:
            return candidate
    raise AppError(
        "Couldn't find a free admission number in this series. "
        "Move the series forward in Settings → Numbering."
    )


async def preview(db: AsyncSession, school_id) -> str:
    """What the next admission would be numbered, without issuing it."""
    session_code = await active_session_code(db)
    row = (await db.execute(
        select(NumberingRule).where(NumberingRule.doc_type == DOC_TYPE).limit(1)
    )).scalar_one_or_none()
    if row is None:
        value = (await db.execute(text(
            "SELECT value FROM school_settings WHERE key = 'admission_settings' LIMIT 1"
        ))).scalar_one_or_none()
        rule = rule_from_admission_settings(value or {})
        if rule is not None:
            return numbering.format_number(rule, rule["next_seq"], session_code=session_code)
    return await numbering.peek(db, school_id=school_id, doc_type=DOC_TYPE, session_code=session_code)
