"""Student ratings — a teacher's read on a child beyond their marks.

Four areas (academics, sports, co-curricular, behaviour), each 1-5 with an
optional remark, recorded per term and attributed to the teacher who gave it.

Why this is not part of the exam tables: a mark is a measurement of one paper, a
rating is a named person's judgement of a child over a term. Storing them
together would let one be read as the other, and would put an opinion inside the
record a result sheet ranks.

Who sees what: staff read and write; a student sees their own card; a guardian
sees their child's (via the child-scoped route in people.py). Remarks are shown
to families too — a rating without its reason invites the worst reading of it.
"""

from __future__ import annotations

import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, Query
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope, assert_student_in_scope
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.models import Staff, Student, StudentRating
from app.schemas import (
    CategoryAverage,
    StudentRatingCard,
    StudentRatingOut,
    StudentRatingSave,
)

router = APIRouter(prefix="/api/erp/student-ratings", tags=["student-ratings"])

_read = require(Permission.STUDENT_READ)
# Teachers already hold GRADE_WRITE — the same permission that lets them record a
# result is what lets them record an assessment.
_write = require(Permission.GRADE_WRITE)


def _out(r: StudentRating) -> StudentRatingOut:
    return StudentRatingOut(
        id=str(r.id), student_id=str(r.student_id), category=r.category,
        rating=int(r.rating), term=r.term, remark=r.remark,
        rated_by=str(r.rated_by) if r.rated_by else None,
        rated_by_name=r.rated_by_name, created_at=r.created_at,
    )


def _card(student: Student | None, student_id: str, rows: list[StudentRating]) -> StudentRatingCard:
    """Averages per area, and overall across every rating given.

    The overall is the mean of the ratings themselves, not the mean of the four
    area averages: a child rated by five teachers on academics and once on sports
    should not have that single sports rating count for a quarter of their standing.
    """
    buckets: dict[str, list[int]] = defaultdict(list)
    for r in rows:
        buckets[r.category].append(int(r.rating))
    by_cat = [
        CategoryAverage(
            category=c,
            average=round(sum(v) / len(v), 2),
            # Each star is worth two points, so a 1-5 rating reads out of 10.
            average_10=round(sum(v) / len(v) * 2, 1),
            count=len(v),
        )
        for c, v in sorted(buckets.items())
    ]
    all_vals = [int(r.rating) for r in rows]
    mean = (sum(all_vals) / len(all_vals)) if all_vals else None
    return StudentRatingCard(
        student_id=student_id,
        student_name=(
            f"{student.first_name} {student.last_name or ''}".strip() or None if student else None
        ),
        overall=round(mean, 2) if mean is not None else None,
        # The year's headline figure. Averaged across every rating on record —
        # all four areas, every teacher, every term — then doubled onto 0-10.
        year_score=round(mean * 2, 1) if mean is not None else None,
        terms=sorted({r.term for r in rows if r.term}),
        by_category=by_cat,
        ratings=[_out(r) for r in rows],
    )


async def rating_card(db: AsyncSession, student_id) -> StudentRatingCard:
    """Shared by the staff, student and guardian reads."""
    student = (await db.execute(
        select(Student).where(Student.id == student_id).limit(1)
    )).scalar_one_or_none()
    rows = list((await db.execute(
        select(StudentRating)
        .where(StudentRating.student_id == student_id)
        .order_by(StudentRating.created_at.desc())
    )).scalars())
    return _card(student, str(student_id), rows)


@router.get("", response_model=StudentRatingCard)
async def student_card(
    student_id: str = Query(...),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentRatingCard:
    """One child's card, for staff (a teacher's own pupils)."""
    await assert_student_in_scope(student_id, principal, db)
    return await rating_card(db, uuid.UUID(student_id))


@router.get("/section/{section_id}", response_model=list[StudentRatingCard])
async def section_cards(
    section_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentRatingCard]:
    """Every child in a section with their standing — the principal's overview.

    One pass over the section's ratings rather than a call per child: a class of
    forty would otherwise be forty round trips to draw one table. Children with
    no ratings yet are still listed, with an empty card, so the gap is visible
    instead of the row simply being absent. A teacher reads their own sections.
    """
    await assert_section_in_scope(section_id, principal, db)
    students = list((await db.execute(
        select(Student)
        .where(Student.section_id == uuid.UUID(section_id))
        .order_by(Student.roll_no.asc().nulls_last(), Student.first_name.asc())
    )).scalars())
    if not students:
        return []
    rows = list((await db.execute(
        select(StudentRating)
        .where(StudentRating.student_id.in_([s.id for s in students]))
        .order_by(StudentRating.created_at.desc())
    )).scalars())
    by_student: dict[str, list[StudentRating]] = defaultdict(list)
    for r in rows:
        by_student[str(r.student_id)].append(r)
    return [_card(s, str(s.id), by_student.get(str(s.id), [])) for s in students]


@router.get("/mine", response_model=StudentRatingCard)
async def my_card(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentRatingCard:
    """The logged-in student's own card."""
    if principal.user_id is None:
        raise ForbiddenError("No student record is linked to this account.")
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1)
    )).scalar_one_or_none()
    if student is None:
        raise ForbiddenError("No student record is linked to this account.")
    return await rating_card(db, student.id)


@router.put("", response_model=StudentRatingCard)
async def save_ratings(
    body: StudentRatingSave,
    principal: Principal = Depends(_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentRatingCard:
    """Record this teacher's ratings for one child.

    A teacher may revise their own rating for an area and term — the unique
    constraint is (student, teacher, category, term), so saving again updates
    rather than stacking a second opinion from the same person. Another teacher's
    rating of the same child is untouched: the card is meant to hold several
    views, not to let the last one to save overwrite everybody else.
    """
    if not body.ratings:
        raise ForbiddenError("Nothing to save.")
    student_ids = {r.student_id for r in body.ratings}
    if len(student_ids) != 1:
        raise ForbiddenError("Save one student's card at a time.")
    # A rating goes on the child's card, which families read: a teacher rates
    # the pupils they teach, not any child in the school.
    await assert_student_in_scope(next(iter(student_ids)), principal, db)
    student_id = uuid.UUID(next(iter(student_ids)))

    author = None
    if principal.user_id is not None:
        author = (await db.execute(
            select(Staff).where(Staff.user_id == principal.user_id).limit(1)
        )).scalar_one_or_none()
    author_name = (
        f"{author.first_name} {author.last_name or ''}".strip() if author else None
    )

    existing = {
        (r.category, r.term): r
        for r in (await db.execute(
            select(StudentRating).where(
                StudentRating.student_id == student_id,
                StudentRating.rated_by == principal.user_id,
            )
        )).scalars()
    }
    for item in body.ratings:
        current = existing.get((item.category, item.term))
        # A cleared star: only this teacher's own rating goes (WEL-117 saved and
        # kept it, because the page left the area out and nothing removed it).
        if item.rating is None:
            if current is not None:
                await db.delete(current)
            continue
        if current is not None:
            current.rating = item.rating
            current.remark = item.remark
            current.rated_by_name = author_name or current.rated_by_name
            continue
        db.add(StudentRating(
            school_id=active_school_id(principal),
            student_id=student_id,
            rated_by=uuid.UUID(str(principal.user_id)) if principal.user_id else None,
            rated_by_name=author_name,
            category=item.category,
            rating=item.rating,
            term=item.term,
            remark=item.remark,
        ))
    await db.flush()
    card = await rating_card(db, student_id)
    await db.commit()
    return card
