"""Post-dated cheques, GST codes on fee components, and student imprest accounts.

  fee_cheques       a cheque handed in against an invoice, usually dated ahead:
                    received, deposited, cleared (which records the payment and
                    issues the receipt) or bounced (which takes the payment back
                    if it had cleared, and can raise a bounce charge), or returned
  fee_components    + hsn_sac: the HSN / SAC code a taxable component is
                    invoiced under, printed on the tax invoice
  imprest_entries   a student's imprest (deposit) account: money the family puts
                    in, small charges the school takes from it, and refunds of
                    what is left; the balance is the sum

Revision ID: 0005_cheques_gst_imprest
Revises: 0004_fee_engine
Create Date: 2026-10-13
"""
from alembic import op

revision = "0005_cheques_gst_imprest"
down_revision = "0004_fee_engine"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS fee_cheques (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
            student_id uuid,
            student_name varchar(200),
            cheque_no varchar(20) NOT NULL,
            bank_name varchar(120) NOT NULL,
            branch varchar(120),
            amount numeric(12,2) NOT NULL,
            cheque_date date NOT NULL,
            received_on date NOT NULL DEFAULT CURRENT_DATE,
            status varchar(12) NOT NULL DEFAULT 'received',
            deposited_on date,
            deposit_account varchar(120),
            cleared_on date,
            payment_id uuid REFERENCES payments(id) ON DELETE SET NULL,
            bounced_on date,
            bounce_reason text,
            bounce_charge numeric(12,2) NOT NULL DEFAULT 0,
            bounce_invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
            notes text,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT ck_fee_cheque_status CHECK (status IN ('received','deposited','cleared','bounced','returned')),
            CONSTRAINT ck_fee_cheque_amount CHECK (amount > 0)
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('fee_cheques')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_fee_cheque_due ON fee_cheques (school_id, status, cheque_date)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_fee_cheque_invoice ON fee_cheques (invoice_id)")
    op.execute("ALTER TABLE fee_components ADD COLUMN IF NOT EXISTS hsn_sac varchar(10)")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS imprest_entries (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            student_id uuid NOT NULL,
            student_name varchar(200),
            kind varchar(10) NOT NULL,
            amount numeric(12,2) NOT NULL,
            method varchar(12),
            reference varchar(120),
            description varchar(300),
            entry_date date NOT NULL DEFAULT CURRENT_DATE,
            receipt_no varchar(40),
            status varchar(10) NOT NULL DEFAULT 'posted',
            cancelled_reason text,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT ck_imprest_kind CHECK (kind IN ('deposit','charge','refund')),
            CONSTRAINT ck_imprest_status CHECK (status IN ('posted','cancelled')),
            CONSTRAINT ck_imprest_amount CHECK (amount > 0)
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('imprest_entries')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_imprest_student ON imprest_entries (school_id, student_id, entry_date)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS imprest_entries CASCADE")
    op.execute("ALTER TABLE fee_components DROP COLUMN IF EXISTS hsn_sac")
    op.execute("DROP TABLE IF EXISTS fee_cheques CASCADE")
