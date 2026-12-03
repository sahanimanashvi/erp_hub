"""Exams & Results — formal exams with marks-entry + result-publishing lifecycle.

Uses table ``erp_exams`` because ``exams`` is owned by the LMS service in this
shared database.

Revision ID: 0014_exams
Revises: 0013_online_exams
Create Date: 2026-07-18
"""
from alembic import op

revision = "0014_exams"
down_revision = "0013_online_exams"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS erp_exams (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
            coordinator_id uuid REFERENCES staff(id) ON DELETE SET NULL,
            name varchar(256) NOT NULL,
            exam_type varchar(20) NOT NULL DEFAULT 'unit_test',
            subject_scope varchar(256) NOT NULL DEFAULT 'All Subjects',
            start_date date,
            end_date date,
            marks_status varchar(16) NOT NULL DEFAULT 'scheduled',
            result_status varchar(16) NOT NULL DEFAULT 'upcoming',
            pass_pct numeric(5,2),
            total_students integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_erp_exam_school ON erp_exams (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_erp_exam_section ON erp_exams (section_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_erp_exam_result_status ON erp_exams (result_status)")
    op.execute("SELECT tenant_rls_policy('erp_exams')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS erp_exams")
