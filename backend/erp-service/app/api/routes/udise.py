"""U-DISE+ readiness — what the school could file today, and what is missing.

U-DISE+ is a STATUTORY return submitted to government. The authoritative field
list is the official Data Capture Format (DCF), which changes year to year and is
not encoded here.

So this endpoint deliberately does NOT generate a submission. It reports
readiness: for each block of information a U-DISE+ return needs, whether the
platform holds the data, holds it partially, or does not hold it at all — and it
computes the aggregates it genuinely can (enrolment by class and gender, staff
headcount) so they can be transcribed into the official form.

The distinction matters. Emitting an official-looking return from data this
incomplete invites someone to file it, and a wrong statutory return is a
regulatory problem for the school, not a missing feature. Being told "you cannot
file yet, and here is precisely what is absent" is the useful answer.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from skolar_common.rbac import Permission, Principal
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import SchoolClass, Section, Staff, Student

router = APIRouter(prefix="/api/erp/udise", tags=["udise"])

_view = require(Permission.ERP_READ)

# Blocks of information a U-DISE+ return needs, in the order a filer meets them.
# `held_by` records where the platform would source each one; `note` explains a
# gap in the school's terms rather than the schema's.
_BLOCKS = [
    ("school_identification", "School identification (U-DISE code, management, category, medium, address)"),
    ("enrolment_by_class_gender", "Enrolment by class and gender"),
    ("enrolment_by_social_category", "Enrolment by social category (SC / ST / OBC / General)"),
    ("children_with_disability", "Children with special needs"),
    ("teachers", "Teaching staff: headcount, qualification, appointment type"),
    ("infrastructure", "Infrastructure: rooms, toilets, drinking water, electricity, library"),
    ("facilities", "Facilities: mid-day meal, ramps, computers, internet"),
]


@router.get("/readiness")
async def udise_readiness(
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """What could be filed today, and what is not held at all."""
    school_id = active_school_id(principal)

    # Enrolment by class x gender — the one block that is genuinely computable.
    rows = (
        await db.execute(
            select(SchoolClass.name, Student.gender, func.count())
            .select_from(Student)
            .join(Section, Section.id == Student.section_id, isouter=True)
            .join(SchoolClass, SchoolClass.id == Section.class_id, isouter=True)
            .group_by(SchoolClass.name, Student.gender)
            .order_by(SchoolClass.name)
        )
    ).all()

    by_class: dict[str, dict[str, int]] = {}
    unassigned: dict[str, int] = {}
    for class_name, gender, n in rows:
        g = (gender or "unspecified").lower()
        bucket = by_class.setdefault(class_name, {}) if class_name else unassigned
        if class_name:
            bucket[g] = bucket.get(g, 0) + int(n)
        else:
            unassigned[g] = unassigned.get(g, 0) + int(n)

    total_students = int(await db.scalar(select(func.count()).select_from(Student)) or 0)

    # Social category, as the student form records it (profile.category).
    cat_rows = (await db.execute(text("SELECT profile->>'category' AS cat, gender, count(*) FROM students GROUP BY 1, 2"))).all()
    by_category: dict[str, dict[str, int]] = {}
    no_category = 0
    for cat, gender, n in cat_rows:
        c = (cat or "").strip().upper()
        c = {"GENERAL": "General", "GEN": "General", "OBC": "OBC", "SC": "SC", "ST": "ST", "EWS": "EWS"}.get(c, c.title() if c else "")
        if not c:
            no_category += int(n)
            continue
        g = (gender or "unspecified").lower()
        by_category.setdefault(c, {})[g] = by_category.setdefault(c, {}).get(g, 0) + int(n)
    unassigned_total = sum(unassigned.values())
    total_staff = int(await db.scalar(select(func.count()).select_from(Staff)) or 0)

    # A block is only "available" when it can be filed as-is. "partial" means the
    # figures would under-report, which on a statutory return is not a smaller
    # problem than missing data — it is a wrong answer.
    enrolment_status = (
        "missing" if total_students == 0
        else "partial" if unassigned_total
        else "available"
    )
    statuses = {
        # The schools table carries name/slug/status/plan only — none of the
        # identification fields a return is keyed on.
        "school_identification": ("missing", "No U-DISE code, management type, category, medium or address is stored."),
        "enrolment_by_class_gender": (
            enrolment_status,
            f"{unassigned_total} of {total_students} students have no class assigned, so per-class counts under-report."
            if unassigned_total else f"{total_students} students, all assigned to a class.",
        ),
        "enrolment_by_social_category": (
            "missing" if total_students == 0 or no_category == total_students else "partial" if no_category else "available",
            f"{no_category} of {total_students} students have no social category on their record, so the counts under-report."
            if no_category else "Every student has a social category recorded.",
        ),
        "children_with_disability": ("missing", "Disability status is not captured on the student record."),
        "teachers": (
            "partial" if total_staff else "missing",
            f"{total_staff} staff recorded, but qualification and appointment type are not captured.",
        ),
        "infrastructure": ("missing", "The platform holds no infrastructure inventory."),
        "facilities": ("missing", "The platform holds no facilities inventory."),
    }

    blocks = [
        {"key": k, "label": label, "status": statuses[k][0], "note": statuses[k][1]}
        for k, label in _BLOCKS
    ]
    ready = sum(1 for b in blocks if b["status"] == "available")

    return {
        "school_id": str(school_id),
        "can_file": ready == len(blocks),
        "blocks_total": len(blocks),
        "blocks_available": ready,
        "blocks": blocks,
        "enrolment": {
            "total_students": total_students,
            "by_class": [
                {"class_name": c, **counts} for c, counts in sorted(by_class.items())
            ],
            "unassigned": {"total": unassigned_total, **unassigned},
        },
        "staff_total": total_staff,
        "by_category": [{"category": c, **counts, "total": sum(counts.values())} for c, counts in sorted(by_category.items())],
        "no_category": no_category,
        "disclaimer": (
            "Readiness view only — not a U-DISE+ submission. The authoritative field "
            "list is the official Data Capture Format for the current year; verify "
            "every figure against it before filing."
        ),
    }
