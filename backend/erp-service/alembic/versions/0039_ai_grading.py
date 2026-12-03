"""AI grading of homework submissions — OCR + marking, recorded alongside the teacher's own.

A student hands work in as text, photos of a page, or a PDF. Nothing read it:
grading was a teacher opening each submission and typing a mark. These columns
hold what the AI made of it so the two never overwrite each other —
``grade``/``feedback`` stay the teacher's field and remain authoritative, while
``ai_*`` records the machine's reading, when it ran, which model produced it and
how sure it was.

Keeping them apart is the point. A single shared column could not answer "did a
person decide this?", and that question is exactly what a mark on a student's
record has to be able to answer.

``homework_tasks.max_marks`` is what the work is graded out of. Homework had no
such field — assignments in the LMS do (``max_points``) but homework tasks never
did, so there was no ceiling to mark against. NULL keeps the old behaviour for
existing rows; the grader treats it as 100 and says so in its feedback.

Revision ID: 0039_ai_grading
Revises: 0038_merge_heads
Create Date: 2026-08-25
"""
import sqlalchemy as sa
from alembic import op

revision = "0039_ai_grading"
down_revision = "0038_merge_heads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("homework_tasks", sa.Column("max_marks", sa.Integer(), nullable=True))

    op.add_column("homework_submissions", sa.Column("ai_status", sa.String(16), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_marks", sa.Numeric(6, 2), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_max_marks", sa.Numeric(6, 2), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_feedback", sa.Text(), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_confidence", sa.String(16), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_model", sa.String(64), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_graded_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("homework_submissions", sa.Column("ai_error", sa.Text(), nullable=True))

    # The grader claims work by status, so this is the query it runs each sweep.
    op.create_index("ix_hw_submissions_ai_status", "homework_submissions", ["ai_status"])


def downgrade() -> None:
    op.drop_index("ix_hw_submissions_ai_status", table_name="homework_submissions")
    for col in ("ai_error", "ai_graded_at", "ai_model", "ai_confidence",
                "ai_feedback", "ai_max_marks", "ai_marks", "ai_status"):
        op.drop_column("homework_submissions", col)
    op.drop_column("homework_tasks", "max_marks")
