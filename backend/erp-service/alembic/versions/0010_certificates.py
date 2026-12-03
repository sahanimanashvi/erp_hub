"""Certificates — bonafide/transfer/character/study/fee issuance lifecycle.

Revision ID: 0010_certificates
Revises: 0009_admissions
Create Date: 2026-07-18
"""
from alembic import op

revision = "0010_certificates"
down_revision = "0009_admissions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS certificates (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            certificate_no varchar(40) NOT NULL,
            student_id uuid REFERENCES students(id) ON DELETE SET NULL,
            student_name varchar(256) NOT NULL,
            adm_no varchar(40),
            class_section varchar(40),
            cert_type varchar(16) NOT NULL,
            request_date date NOT NULL DEFAULT current_date,
            issued_date date,
            status varchar(16) NOT NULL DEFAULT 'pending',
            approved_by varchar(128),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_certificate_school ON certificates (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_certificate_student ON certificates (student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_certificate_type ON certificates (cert_type)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_certificate_status ON certificates (status)")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_certificate_no "
        "ON certificates (school_id, certificate_no)"
    )
    op.execute("SELECT tenant_rls_policy('certificates')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS certificates")
