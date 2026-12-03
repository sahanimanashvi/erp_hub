"""A child's marked assignments, for the parent's Grades page (Parent BUG-028).

The Assignment Grades card listed only ERP homework whose teacher had typed a
grade string. Work set on an LMS course and marked there (points out of the
assignment's maximum, no grade string) never appeared, nor did homework the AI
had marked that a teacher had not yet re-graded. This module puts both stores
into one list and works out a score wherever there is a number to work from.

The summary is the assignments' own average. It is not part of the exam
Overall on the same page, which comes from formal exam marks only.
"""

from __future__ import annotations

import re
from typing import Any

_FRACTION = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)\s*$")
_NUMBER = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*$")


def _num(v: Any) -> float | None:
    return None if v is None else float(v)


def score_of(grade: str | None, max_marks: float | None) -> tuple[float | None, float | None]:
    """Marks and out-of from what a teacher wrote: "14/20", or "8" when the task
    has a maximum. A letter grade ("A", "Good") has no number to average."""
    text = (grade or "").strip()
    m = _FRACTION.match(text)
    if m and float(m.group(2)) > 0:
        return float(m.group(1)), float(m.group(2))
    m = _NUMBER.match(text)
    if m and max_marks:
        return float(m.group(1)), float(max_marks)
    return None, None


def _pct(marks: float | None, out_of: float | None) -> float | None:
    if marks is None or not out_of:
        return None
    return round(marks / out_of * 100, 1)


def fmt(v: float) -> str:
    return str(int(v)) if float(v).is_integer() else f"{v:g}"


def homework_item(r: Any) -> dict | None:
    """One ERP homework hand-in, or None while nobody has marked it."""
    grade = (r.grade or "").strip()
    provisional = False
    if grade:
        marks, out_of = score_of(grade, _num(r.max_marks))
    elif r.ai_status == "graded" and r.ai_marks is not None:
        # The AI's mark, until the teacher gives their own; said so on the row
        # and left out of the average.
        marks, out_of = _num(r.ai_marks), _num(r.ai_max_marks) or _num(r.max_marks)
        grade = f"{fmt(marks)}/{fmt(out_of)}" if out_of else fmt(marks)
        provisional = True
    else:
        return None
    return {
        "id": str(r.id), "source": "homework", "title": r.title, "subject": r.subject,
        "task_type": r.task_type,
        "submitted_at": r.submitted_at.isoformat() if r.submitted_at else None,
        "is_late": bool(r.is_late), "grade": grade, "marks": marks, "max_marks": out_of,
        "percent": _pct(marks, out_of), "feedback": r.feedback, "provisional": provisional,
    }


def course_item(r: Any) -> dict:
    """One LMS course assignment the teacher has graded: points, no grade string."""
    marks, out_of = _num(r.points), _num(r.max_points)
    return {
        "id": str(r.id), "source": "course", "title": r.title, "subject": r.course,
        "task_type": "assignment",
        "submitted_at": r.submitted_at.isoformat() if r.submitted_at else None,
        "is_late": False, "grade": f"{fmt(marks)}/{fmt(out_of)}" if out_of else fmt(marks),
        "marks": marks, "max_marks": out_of, "percent": _pct(marks, out_of),
        "feedback": r.feedback, "provisional": False,
    }


def assignment_grades(homework_rows: list[Any], course_rows: list[Any]) -> dict:
    items = [x for x in (homework_item(r) for r in homework_rows) if x is not None]
    items += [course_item(r) for r in course_rows]
    items.sort(key=lambda x: x["submitted_at"] or "", reverse=True)
    scored = [x["percent"] for x in items if x["percent"] is not None and not x["provisional"]]
    return {
        "items": items,
        "summary": {
            "graded": len(items),
            "scored": len(scored),
            "average_percent": round(sum(scored) / len(scored), 1) if scored else None,
        },
    }
