"""Student records — a single tenant-scoped log behind six principal modules:
achievements, behaviour, discipline, medical-room, healthcare, co-curricular.

Revision ID: 0015_student_records
Revises: 0014_exams
Create Date: 2026-07-25
"""
from alembic import op

revision = "0015_student_records"
down_revision = "0014_exams"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS student_records (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            student_id uuid NOT NULL,
            kind varchar(24) NOT NULL,
            title varchar(200) NOT NULL,
            category varchar(64),
            points integer,
            occurred_on date NOT NULL,
            note text,
            recorded_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_student_records_school_kind ON student_records (school_id, kind)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_student_records_student ON student_records (student_id)")
    # Standard tenant isolation (helper defined in 0001_erp_core).
    op.execute("SELECT tenant_rls_policy('student_records')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS student_records")
