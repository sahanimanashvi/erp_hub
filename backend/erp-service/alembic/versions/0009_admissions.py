"""Admissions — enquiry/application/interview/offer/enrolled pipeline.

Revision ID: 0009_admissions
Revises: 0008_hr_leave_payroll
Create Date: 2026-07-18
"""
from alembic import op

revision = "0009_admissions"
down_revision = "0008_hr_leave_payroll"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS admission_applications (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            application_no varchar(32) NOT NULL,
            academic_year varchar(16) NOT NULL,
            applicant_name varchar(256) NOT NULL,
            class_applied varchar(64),
            parent_name varchar(256),
            phone varchar(32),
            email varchar(320),
            source varchar(16) NOT NULL DEFAULT 'website',
            stage varchar(16) NOT NULL DEFAULT 'enquiry',
            doc_status varchar(16) NOT NULL DEFAULT 'pending',
            missing_docs integer NOT NULL DEFAULT 0,
            fee_status varchar(20) NOT NULL DEFAULT 'not_started',
            notes varchar(512),
            enrolled_student_id uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_admission_school ON admission_applications (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_admission_stage ON admission_applications (stage)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_admission_source ON admission_applications (source)")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_admission_appno "
        "ON admission_applications (school_id, application_no)"
    )
    op.execute("SELECT tenant_rls_policy('admission_applications')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS admission_applications")
