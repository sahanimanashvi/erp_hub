"""Session details — the fields the Add Session screen collects beyond a name.

`academic_years` held only name / start / end / is_current, so the session form
could not record a batch code, a description, which session the timetable is
inherited from, or the enabled-vs-current distinction (a session stays selectable
for reports long after it stops being the active one).

Additive and idempotent: existing rows default to enabled, which is what they
effectively were when the only flag was is_current.

Revision ID: 0027_session_details
Revises: 0026_module_records
Create Date: 2026-08-14
"""
from alembic import op

revision = "0027_session_details"
down_revision = "0026_module_records"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE academic_years
            ADD COLUMN IF NOT EXISTS code                 varchar(32),
            ADD COLUMN IF NOT EXISTS description          text,
            ADD COLUMN IF NOT EXISTS timetable_session_id uuid,
            ADD COLUMN IF NOT EXISTS is_enabled           boolean NOT NULL DEFAULT true
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER TABLE academic_years
            DROP COLUMN IF EXISTS code,
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS timetable_session_id,
            DROP COLUMN IF EXISTS is_enabled
        """
    )
