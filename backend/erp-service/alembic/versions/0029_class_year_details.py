"""Per-year class configuration — backs the Add Class Details screen.

A class runs for `classes.no_of_sessions` years, and each year carries its own
name, code and internal-exam rules ("best 3 of 5", elective count). Those are
per (class, session, year), so they cannot be more columns on `classes` without
collapsing every year of a multi-year course onto one row.

Revision ID: 0029_class_year_details
Revises: 0028_class_details
Create Date: 2026-08-14
"""
from alembic import op

revision = "0029_class_year_details"
down_revision = "0028_class_details"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS class_year_details (
            id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id              uuid NOT NULL,
            class_id               uuid NOT NULL,
            academic_year_id       uuid,
            year_no                integer NOT NULL DEFAULT 1,
            name                   varchar(64),
            code                   varchar(64),
            max_internal_exam      integer,
            best_internal_count    integer,
            elective_subject_count integer,
            is_enabled             boolean NOT NULL DEFAULT true,
            created_at             timestamptz NOT NULL DEFAULT now(),
            updated_at             timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    # One row per class/session/year — the screen upserts on this key, so a
    # re-submit edits the year rather than stacking duplicates.
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_class_year_detail
            ON class_year_details (school_id, class_id, academic_year_id, year_no)
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_cyd_class ON class_year_details (class_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS class_year_details")
