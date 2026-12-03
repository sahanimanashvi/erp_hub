"""The AI mark on a homework submission: how it is cleared, and how it is read.

The clearing is what these tests are really for. ``BaseRepository.update``
ignores any value that is None — the exact value needed to blank a column — so
routing a reset through it leaves the old mark in place and nothing anywhere
says so. That failure is invisible: the row still has a mark, just the wrong
one, attached to work that has since been replaced or re-read.
"""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.ai_grading import Outcome, summary_line  # noqa: E402
from app.api.routes.homework import _clear_ai_mark, _sub_out  # noqa: E402
from app.models import HomeworkSubmission  # noqa: E402

AI_FIELDS = (
    "ai_status", "ai_marks", "ai_max_marks", "ai_feedback",
    "ai_confidence", "ai_model", "ai_graded_at", "ai_error",
)


def _graded_submission() -> HomeworkSubmission:
    """A row that has already been read and marked by the AI."""
    return HomeworkSubmission(
        id=uuid.uuid4(), school_id=uuid.uuid4(), task_id=uuid.uuid4(), student_id=uuid.uuid4(),
        content="my answer", attachments=[], is_late=False, status="submitted",
        ai_status="graded", ai_marks=17.5, ai_max_marks=20, ai_feedback="Good working.",
        ai_confidence="high", ai_model="claude-opus-5",
        ai_graded_at=datetime(2026, 8, 26, tzinfo=timezone.utc), ai_error=None,
    )


def test_clear_ai_mark_blanks_every_ai_column():
    row = _graded_submission()
    _clear_ai_mark(row)
    assert [getattr(row, f) for f in AI_FIELDS] == [None] * len(AI_FIELDS)


def test_clear_ai_mark_leaves_the_teachers_own_grade_alone():
    """A re-read replaces the machine's opinion, never a person's."""
    row = _graded_submission()
    row.grade, row.feedback, row.status = "18/20", "Well done", "reviewed"
    _clear_ai_mark(row)
    assert (row.grade, row.feedback, row.status) == ("18/20", "Well done", "reviewed")
    assert row.content == "my answer"


def test_clear_ai_mark_also_clears_a_recorded_failure():
    """Otherwise a re-run shows the previous run's error beside its own spinner."""
    row = _graded_submission()
    row.ai_status, row.ai_error = "failed", "read timeout"
    _clear_ai_mark(row)
    assert row.ai_status is None and row.ai_error is None


def test_submission_out_carries_the_ai_mark_to_the_staff_portal():
    """The drawer decides what to show from these fields; dropping one hides it."""
    out = _sub_out(_graded_submission(), None)
    assert out.ai_status == "graded"
    assert (out.ai_marks, out.ai_max_marks) == (17.5, 20.0)
    assert out.ai_confidence == "high"
    assert out.ai_feedback == "Good working."


def test_submission_out_reports_an_unmarked_row_as_unmarked():
    row = _graded_submission()
    _clear_ai_mark(row)
    out = _sub_out(row, None)
    # None, not "pending" and not 0 — the portal offers "Mark this with AI" here,
    # and a zero would read as a student who scored nothing.
    assert out.ai_status is None and out.ai_marks is None


# --- the principal's summary line -------------------------------------------
# It is the only number in this feature nobody can check by eye: a teacher sees
# each mark, a parent sees one. The principal sees an average, and a wrong one
# still looks like an average.


def _o(status: str, marks=None, max_marks=None) -> Outcome:
    return Outcome("sub", "stu", status, marks, max_marks, None)


def test_summary_counts_and_averages_the_marked_work():
    line = summary_line([_o("graded", 10, 20), _o("graded", 20, 20)])
    assert line == "2 of 2 marked · average 15/20"


def test_summary_average_excludes_unreadable_rather_than_scoring_it_zero():
    """A failed upload is not a zero — averaging it in would misreport the class."""
    line = summary_line([_o("graded", 18, 20), _o("unreadable")])
    assert "average 18/20" in line
    assert "1 unreadable" in line
    assert line.startswith("1 of 2 marked")


def test_summary_reports_a_run_that_could_not_happen():
    line = summary_line([_o("failed"), _o("failed")])
    # No average at all rather than 0 — nothing was read, so there is no number.
    assert line == "0 of 2 marked · 2 could not be checked"
    assert "average" not in line


def test_summary_keeps_a_fractional_average_readable():
    line = summary_line([_o("graded", 10, 20), _o("graded", 15, 20)])
    assert "average 12.5/20" in line


def test_summary_omits_the_ceiling_when_the_task_never_set_one():
    line = summary_line([_o("graded", 7, None)])
    assert line == "1 of 1 marked · average 7"
