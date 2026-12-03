"""Subject details — the fields the Manage Subject screen searches and lists.

`subjects` held only name and code, so a subject could not say which session,
class or class-year it belongs to, what it is marked out of, what counts as a
pass, whether it is elective, or whether it is still enabled. The Manage Subject
screen searches on the first three and lists the rest, so all of it lived only
in the mockup.

The unique key has to move with it. `uq_subject_school_code` made a code unique
per school, but codes are naturally reused across classes — "002" for Nursery
Urdu and "002" for Class 1 Urdu are different subjects. Re-keyed on
(school, session, class, code) with NULLS NOT DISTINCT, so the existing rows
(which have no session or class) still collide on code alone exactly as before
rather than silently allowing duplicates.

Additive and idempotent; existing rows default to enabled and non-elective.

Revision ID: 0031_subject_details
Revises: 0030_cyd_null_session
Create Date: 2026-08-14
"""
from alembic import op

revision = "0031_subject_details"
down_revision = "0030_cyd_null_session"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE subjects
            ADD COLUMN IF NOT EXISTS academic_year_id      uuid,
            ADD COLUMN IF NOT EXISTS class_id              uuid,
            ADD COLUMN IF NOT EXISTS class_year_detail_id  uuid,
            ADD COLUMN IF NOT EXISTS sort_order            integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_marks           numeric(6,2),
            ADD COLUMN IF NOT EXISTS passing_marks         numeric(6,2),
            ADD COLUMN IF NOT EXISTS is_elective           boolean NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS is_enabled            boolean NOT NULL DEFAULT true
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_subject_class ON subjects (class_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_subject_year ON subjects (academic_year_id)")
    # Old key was (school_id, code); it is a table constraint, not a bare index.
    op.execute("ALTER TABLE subjects DROP CONSTRAINT IF EXISTS uq_subject_school_code")
    op.execute("DROP INDEX IF EXISTS uq_subject_school_code")
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_subject_scope_code
            ON subjects (school_id, academic_year_id, class_id, code)
            NULLS NOT DISTINCT
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_subject_scope_code")
    op.execute("DROP INDEX IF EXISTS ix_subject_class")
    op.execute("DROP INDEX IF EXISTS ix_subject_year")
    op.execute(
        """
        ALTER TABLE subjects
            DROP COLUMN IF EXISTS academic_year_id,
            DROP COLUMN IF EXISTS class_id,
            DROP COLUMN IF EXISTS class_year_detail_id,
            DROP COLUMN IF EXISTS sort_order,
            DROP COLUMN IF EXISTS total_marks,
            DROP COLUMN IF EXISTS passing_marks,
            DROP COLUMN IF EXISTS is_elective,
            DROP COLUMN IF EXISTS is_enabled
        """
    )
    op.execute(
        """
        ALTER TABLE subjects
            ADD CONSTRAINT uq_subject_school_code UNIQUE (school_id, code)
        """
    )
