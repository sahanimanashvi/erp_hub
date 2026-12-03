"""Money taken during admission, before the child is a student.

  admission_payments  the application form fee, the registration fee, the seat
                      confirmation amount (and anything else) paid against an
                      enquiry, each with its own receipt number

A payment keeps the applicant's name, so its receipt still reads correctly if the
enquiry is later deleted (the link is then cleared, not the payment). A wrong
payment is cancelled with a reason, never deleted; the ledger posts the paid ones.

Revision ID: 0057_admission_payments
Revises: 0056_ledger
Create Date: 2026-10-13
"""
from alembic import op

revision = "0057_admission_payments"
down_revision = "0056_ledger"
branch_labels = None
depends_on = None

DDL = [
    """
    CREATE TABLE IF NOT EXISTS admission_payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        application_id uuid REFERENCES admission_applications(id) ON DELETE SET NULL,
        receipt_no varchar(40) NOT NULL,
        kind varchar(16) NOT NULL,
        amount numeric(12,2) NOT NULL,
        method varchar(16) NOT NULL DEFAULT 'cash',
        reference varchar(120),
        paid_on date NOT NULL DEFAULT CURRENT_DATE,
        payer_name varchar(200),
        applicant_name varchar(256) NOT NULL,
        class_applied varchar(64),
        notes text,
        status varchar(12) NOT NULL DEFAULT 'paid',
        cancelled_reason text,
        cancelled_at timestamptz,
        collected_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_admission_payment_receipt UNIQUE (school_id, receipt_no),
        CONSTRAINT ck_admission_payment_kind CHECK (kind IN ('form','registration','seat','other')),
        CONSTRAINT ck_admission_payment_status CHECK (status IN ('paid','cancelled')),
        CONSTRAINT ck_admission_payment_amount CHECK (amount > 0)
    )
    """,
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    op.execute("SELECT tenant_rls_policy('admission_payments')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_admission_payment_app ON admission_payments (application_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_admission_payment_date ON admission_payments (school_id, paid_on)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS admission_payments CASCADE")
