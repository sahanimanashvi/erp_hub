"""Fee submission forms — a parent's post-payment form to the fee department.

Same self-contained RLS pattern as 0001 (tenant_rls_policy already exists).

Revision ID: 0002_fee_submissions
Revises: 0001_payment_core
Create Date: 2026-07-24
"""
from alembic import op

revision = "0002_fee_submissions"
down_revision = "0001_payment_core"
branch_labels = None
depends_on = None

DDL = """
CREATE TABLE fee_submissions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL,
    student_id uuid,
    student_name varchar(200),
    payment_id uuid,
    invoice_id uuid,
    submitted_by uuid,
    parent_name varchar(200) NOT NULL,
    contact varchar(40),
    purpose varchar(60) NOT NULL DEFAULT 'fee_payment',
    amount numeric(10,2),
    reference varchar(120),
    message text,
    status varchar(12) NOT NULL DEFAULT 'new',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
)
"""

INDEXES = [
    "CREATE INDEX ix_fee_submissions_school ON fee_submissions(school_id)",
    "CREATE INDEX ix_fee_submissions_submitted_by ON fee_submissions(submitted_by)",
    "CREATE INDEX ix_fee_submissions_status ON fee_submissions(status)",
]


def upgrade() -> None:
    op.execute(DDL)
    for stmt in INDEXES:
        op.execute(stmt)
    op.execute("SELECT tenant_rls_policy('fee_submissions')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS fee_submissions CASCADE")
