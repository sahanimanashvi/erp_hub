"""Attendance module — daily present/absent/late per student or staff.

Revision ID: 0007_attendance
Revises: 0006_student_profile
Create Date: 2026-07-18
"""
from alembic import op

revision = "0007_attendance"
down_revision = "0006_student_profile"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS attendance (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            person_type varchar(16) NOT NULL,
            person_id uuid NOT NULL,
            date date NOT NULL,
            status varchar(16) NOT NULL,
            section_id uuid,
            marked_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_person_date "
        "ON attendance (school_id, person_type, person_id, date)"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_attendance_school_date ON attendance (school_id, date)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_attendance_person_id ON attendance (person_id)")
    # Standard tenant isolation (helper defined in 0001_erp_core).
    op.execute("SELECT tenant_rls_policy('attendance')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS attendance")
