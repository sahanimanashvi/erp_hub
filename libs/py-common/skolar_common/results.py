"""Formal-exam results, read from the ERP store.

`erp_exams → exam_papers → exam_marks` is the canonical record of what a student
scored in a school's formal exams: it is what Add Exam Result writes, what the
result sheet ranks and what the publish gate releases. Until now nothing else
read it, so marks entered there never reached the three screens that show a
student their grades — the student's own grades page, the parent's child-grades
view and the report-card builder. Those all read lms-service's `exam_results`
gradebook instead, and the two stores never met.

Both services need the same rows and run against the same database, so the query
lives here rather than being copied into each. The gradebook is not discarded:
teachers enter class assessments there and those are real marks, so the readers
merge the two and let the formal result win where both describe the same paper.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

# An absence is a result (it belongs on a report card); a paper still waiting to
# be marked is not, and must not reach a marksheet as a zero.
_FORMAL_SQL = text(
    "SELECT e.name AS exam, e.exam_type, e.result_status, "
    "       p.subject_name AS subject, p.paper_date AS exam_date, p.max_marks, "
    "       m.marks_obtained, m.is_absent, m.grade_letter, m.remarks "
    "FROM exam_marks m "
    "JOIN exam_papers p ON p.id = m.paper_id "
    "JOIN erp_exams e ON e.id = p.exam_id "
    "WHERE m.student_id = :sid "
    "  AND (m.marks_obtained IS NOT NULL OR m.is_absent) "
    "ORDER BY p.paper_date DESC NULLS LAST"
)


async def formal_results(db: AsyncSession, student_id: Any) -> list[dict]:
    """One student's formal-exam marks, in the gradebook's own row shape.

    Returns **every** paper the student has a mark for, each carrying
    ``published``. The release gate lives in ``merge_results`` instead, and it
    has to: a held-back paper must still suppress its gradebook twin, so the
    code that drops unpublished rows cannot run before the code that matches
    the two stores up. Filtering here first is what leaked a held-back result
    to a family — see ``merge_results``.

    So nothing shown to a student or parent should read this list directly:
    pass it through ``merge_results(..., published_only=True)``.
    """
    rows = (await db.execute(_FORMAL_SQL, {"sid": str(student_id)})).all()
    out: list[dict] = []
    for r in rows:
        out.append({
            "exam": r.exam,
            "exam_type": r.exam_type,
            "subject": r.subject or None,
            "exam_date": r.exam_date.isoformat() if r.exam_date else None,
            # None for an absentee — the row says they sat nothing, not that they
            # scored zero, and every reader already renders a null as "—".
            "marks_obtained": None if r.is_absent else float(r.marks_obtained),
            "max_marks": float(r.max_marks) if r.max_marks is not None else None,
            "grade_letter": r.grade_letter,
            "remarks": r.remarks,
            "is_absent": bool(r.is_absent),
            # Whether the school has RELEASED this paper's result. Staff readers
            # merge with published_only=False so marks can be checked as they
            # are entered, which means a reader that produces a document for the
            # family — the report card — has to be able to tell the two apart.
            # Without this flag the principal's copy of a card silently included
            # exams the school had held back, and disagreed with the copy the
            # same student printed from their own portal.
            "published": r.result_status == "published",
            "source": "exam",
        })
    return out


def merge_results(
    formal: list[dict], gradebook: list[dict], *, published_only: bool
) -> list[dict]:
    """Formal results first, then gradebook rows that don't duplicate them.

    A school that runs the same unit test through both stores would otherwise
    have it counted twice on a marksheet. Same subject on the same date is taken
    to be the same paper, and the formal record wins — it is the one the result
    sheet ranked and the school published.

    ``published_only`` is the gate the ERP result sheet applies: staff read
    marks as they are entered, students and parents only once the school
    releases them. It is applied **after** the two stores are matched up, and
    that order is the whole point of this function.

    A paper the school has held back wins too — by suppressing its gradebook
    twin and then saying nothing. When this gate ran before the matching (the
    caller filtered the formal list and this function de-duplicated against
    what survived), a held-back paper left no key to match on, so the
    gradebook copy of the very same mark surfaced on the child's own grades
    page: TCH-059 saw a 37/50 the school had deliberately not released. The
    gradebook has no release gate of its own, so it cannot be trusted to
    withhold a mark the formal record is holding back.
    """
    seen = {(r.get("subject"), r.get("exam_date")) for r in formal}
    if published_only:
        formal = [r for r in formal if r.get("published")]
    extra = [g for g in gradebook if (g.get("subject"), g.get("exam_date")) not in seen]
    for g in extra:
        g.setdefault("source", "gradebook")
        # The teacher gradebook has no release gate — a mark typed there is
        # visible to the child the moment it is saved — so those rows are
        # released by definition.
        g.setdefault("published", True)
    return formal + extra
