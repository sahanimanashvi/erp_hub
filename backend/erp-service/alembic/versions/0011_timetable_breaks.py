"""Timetable breaks — allow subjectless break rows (e.g. Lunch).

Revision ID: 0011_timetable_breaks
Revises: 0010_certificates
Create Date: 2026-07-18
"""
from alembic import op

revision = "0011_timetable_breaks"
down_revision = "0010_certificates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE timetable_slots ALTER COLUMN subject_id DROP NOT NULL")
    op.execute("ALTER TABLE timetable_slots ADD COLUMN IF NOT EXISTS is_break boolean NOT NULL DEFAULT false")
    op.execute("ALTER TABLE timetable_slots ADD COLUMN IF NOT EXISTS label varchar(64)")


def downgrade() -> None:
    op.execute("ALTER TABLE timetable_slots DROP COLUMN IF EXISTS label")
    op.execute("ALTER TABLE timetable_slots DROP COLUMN IF EXISTS is_break")
    # Note: subject_id is left nullable on downgrade (break rows may exist).
