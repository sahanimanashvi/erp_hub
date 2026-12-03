"""College semester fees.

  college_fee_lines   what one fee component costs in one semester of a programme.
                      batch_id NULL is the programme's fee; a row for a batch
                      overrides it for that intake only (a fee revised for new
                      admissions leaves earlier batches on their own fee).

Billing raises ordinary invoices ("Semester 3 · BCOM 2026-29"), with a line per
component and the student's concessions applied, so they are paid and receipted
like every other fee.

Revision ID: 0007_college_fees
Revises: 0006_invoice_status_len
Create Date: 2026-10-14
"""
from alembic import op

revision = "0007_college_fees"
down_revision = "0006_invoice_status_len"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_fee_lines (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        programme_id uuid NOT NULL,
        batch_id uuid,
        semester_no integer NOT NULL,
        component_id uuid NOT NULL REFERENCES fee_components(id) ON DELETE RESTRICT,
        amount numeric(12,2) NOT NULL,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_fee_line CHECK (amount > 0 AND semester_no BETWEEN 1 AND 14)
    )
    """)
    op.execute("SELECT tenant_rls_policy('college_fee_lines')")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_college_fee_line ON college_fee_lines "
               "(programme_id, COALESCE(batch_id, '00000000-0000-0000-0000-000000000000'::uuid), semester_no, component_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS college_fee_lines CASCADE")
