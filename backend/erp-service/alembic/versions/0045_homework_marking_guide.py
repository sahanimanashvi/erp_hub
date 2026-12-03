"""A teacher-only marking guide on homework, for the AI marker to check against.

An assignment written with AI comes with the expected answers. They cannot go in
``description`` — that is the text the class reads — so they get their own
column, which no student route returns, and which the AI marker reads alongside
the description when it checks a hand-in.

Additive and idempotent.

Revision ID: 0045_homework_marking_guide
Revises: 0044_teacher_notes
Create Date: 2026-09-21
"""
from alembic import op

revision = "0045_homework_marking_guide"
down_revision = "0044_teacher_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE homework_tasks ADD COLUMN IF NOT EXISTS marking_guide text")


def downgrade() -> None:
    op.execute("ALTER TABLE homework_tasks DROP COLUMN IF EXISTS marking_guide")
