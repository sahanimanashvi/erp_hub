"""Reconstruct the ptm_meetings table (parent-teacher meetings).

RECOVERY MIGRATION. A ``0019_ptm_meetings`` revision was applied to the live
database (it created the ``ptm_meetings`` table + its indexes and stamped
``alembic_version_erp`` to this id) but its file was lost, leaving alembic unable
to locate the current revision — every ``upgrade``/``downgrade`` errored. This
file restores the revision so the history is valid and linear again.

The DDL is reconstructed faithfully from the live table and is fully idempotent
(``IF NOT EXISTS``), so re-applying it against the database that already has the
table is a safe no-op; on a fresh database it builds the table correctly.

NB: there is currently no ORM model or route using this table in erp-service —
it backs a parent-teacher-meeting feature that was migrated but not yet built.
The table is preserved (not dropped) so no schema/data is lost.

Revision ID: 0019_ptm_meetings
Revises: 0018_user_prefs_updated_at
Create Date: 2026-08-08
"""
from alembic import op

revision = "0019_ptm_meetings"
down_revision = "0018_user_prefs_updated_at"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS ptm_meetings (
            id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id        uuid NOT NULL,
            teacher_id       uuid,
            student_id       uuid,
            guardian_id      uuid,
            section_id       uuid,
            parent_name      varchar(256),
            student_name     varchar(256),
            title            varchar(256) NOT NULL,
            meeting_type     varchar(32)  NOT NULL DEFAULT 'academic',
            scheduled_at     timestamptz  NOT NULL,
            duration_mins    integer      NOT NULL DEFAULT 30,
            mode             varchar(16)  NOT NULL DEFAULT 'in_person',
            location         varchar(128),
            meeting_url      varchar(1024),
            topic            text,
            status           varchar(16)  NOT NULL DEFAULT 'scheduled',
            notes            text,
            outcome          text,
            cancelled_reason varchar(255),
            completed_at     timestamptz,
            created_by       uuid,
            created_at       timestamptz  NOT NULL DEFAULT now(),
            updated_at       timestamptz  NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_ptm_school_when ON ptm_meetings (school_id, scheduled_at DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ptm_teacher_when ON ptm_meetings (school_id, teacher_id, scheduled_at DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_ptm_student ON ptm_meetings (student_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ptm_meetings")
