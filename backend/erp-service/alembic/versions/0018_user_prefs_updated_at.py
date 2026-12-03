"""Add user_preferences.updated_at, and backfill attendance.section_id.

Two unrelated-looking fixes, both prerequisites for the teacher portal:

1. ``UserPreference`` (app/models.py) declares ``updated_at`` NOT NULL, but
   0005_user_preferences.py never created the column. Every ORM read of the
   table therefore raised UndefinedColumn -> 500, which is why the preferences
   routes were never wired up and why the Settings page has no backend.

2. ``GET /api/erp/attendance`` gained a ``section_id`` filter. Rows marked before
   ``section_id`` was populated have it NULL and would silently vanish behind
   that filter, making a teacher's saved attendance look lost. The student's
   current section is the correct value for those rows.

Revision ID: 0018_user_prefs_updated_at
Revises: 0017_exam_questions_attempts
Create Date: 2026-07-29
"""
from alembic import op

revision = "0018_user_prefs_updated_at"
down_revision = "0017_exam_questions_attempts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE user_preferences "
        "ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()"
    )
    op.execute(
        """
        UPDATE attendance a
           SET section_id = s.section_id
          FROM students s
         WHERE a.person_type = 'student'
           AND a.person_id = s.id
           AND a.section_id IS NULL
           AND s.section_id IS NOT NULL
        """
    )


def downgrade() -> None:
    # The backfill is not reversed: the values are correct, and the pre-migration
    # NULLs carried no information.
    op.execute("ALTER TABLE user_preferences DROP COLUMN IF EXISTS updated_at")
