"""Which examination board a school follows.

The LMS content bank is keyed on board, class and subject (cbse.10.math), and
nothing on a school said which board it teaches — so no school could be shown
the bank's syllabus or its notes. The super admin sets it when the institution
is set up; a school with none set simply gets no bank, exactly as before.

The value is a bank board code (`cbse`, `cisce`, `mh-sb`), not a display name,
so it joins straight onto content.boards without a lookup table here.

Revision ID: 0011_school_board
Revises: 0010_institution_type
Create Date: 2026-10-26
"""
from alembic import op

revision = "0011_school_board"
down_revision = "0010_institution_type"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE schools ADD COLUMN IF NOT EXISTS board varchar(32)")


def downgrade() -> None:
    op.execute("ALTER TABLE schools DROP COLUMN IF EXISTS board")
