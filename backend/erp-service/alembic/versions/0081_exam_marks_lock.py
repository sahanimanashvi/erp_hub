"""Exam marks lock.

docs/erp-review ARCHITECTURE F7 step 4: marks are locked before results are
processed and published, and the backend refuses edits after the lock.
``marks_status`` is the progress figure (scheduled → in_progress →
completed) the API derives from the mark rows, so the lock is its own
column: when it was locked and by whom. Publishing results locks an exam that
is not locked yet; unlocking clears both, and both are audited by the route.

Revision ID: 0081_exam_marks_lock
Revises: 0080_teaching_assignments
"""
from __future__ import annotations

from alembic import op

revision = "0081_exam_marks_lock"
down_revision = "0080_teaching_assignments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE erp_exams ADD COLUMN IF NOT EXISTS marks_locked_at timestamptz")
    op.execute("ALTER TABLE erp_exams ADD COLUMN IF NOT EXISTS marks_locked_by uuid")
    # Results already out were final: lock them as of their publication.
    op.execute(
        "UPDATE erp_exams SET marks_locked_at = coalesce(published_at, now()) "
        "WHERE result_status = 'published' AND marks_locked_at IS NULL"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE erp_exams DROP COLUMN IF EXISTS marks_locked_by")
    op.execute("ALTER TABLE erp_exams DROP COLUMN IF EXISTS marks_locked_at")
