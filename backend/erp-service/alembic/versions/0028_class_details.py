"""Class details — the fields the Add Class screen collects beyond name + level.

`classes` held only name and level, so a class could not record which session it
belongs to, its department, whether it runs yearly or by semester, a class code,
or the enabled flag the class list reports as Status.

"Class Sequence" on that screen maps onto the existing `level` column rather than
a new one: level already orders every class picker in the portal, and a second
sequence field would be a rival source of truth for the same ordering.

Additive and idempotent; existing rows default to one session and enabled.

Revision ID: 0028_class_details
Revises: 0027_session_details
Create Date: 2026-08-14
"""
from alembic import op

revision = "0028_class_details"
down_revision = "0027_session_details"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE classes
            ADD COLUMN IF NOT EXISTS academic_year_id uuid,
            ADD COLUMN IF NOT EXISTS department       varchar(64),
            ADD COLUMN IF NOT EXISTS class_type       varchar(32),
            ADD COLUMN IF NOT EXISTS no_of_sessions   integer NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS code             varchar(64),
            ADD COLUMN IF NOT EXISTS description      text,
            ADD COLUMN IF NOT EXISTS is_enabled       boolean NOT NULL DEFAULT true
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_classes_academic_year ON classes (academic_year_id)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_classes_academic_year")
    op.execute(
        """
        ALTER TABLE classes
            DROP COLUMN IF EXISTS academic_year_id,
            DROP COLUMN IF EXISTS department,
            DROP COLUMN IF EXISTS class_type,
            DROP COLUMN IF EXISTS no_of_sessions,
            DROP COLUMN IF EXISTS code,
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS is_enabled
        """
    )
