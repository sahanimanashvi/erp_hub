"""A payment is never deleted with its invoice.

``payments.invoice_id`` was ON DELETE CASCADE, so deleting an invoice destroyed
the record of money the school had received against it — the receipt the
parent holds would then point at nothing. RESTRICT makes the database refuse;
an invoice that was raised in error is cancelled (status), and a payment is
reversed through a refund, both of which keep the history.

Revision ID: 0008_payments_restrict
Revises: 0007_college_fees
"""
from __future__ import annotations

from alembic import op

revision = "0008_payments_restrict"
down_revision = "0007_college_fees"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_invoice_id_fkey")
    op.execute(
        "ALTER TABLE payments ADD CONSTRAINT payments_invoice_id_fkey "
        "FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_invoice_id_fkey")
    op.execute(
        "ALTER TABLE payments ADD CONSTRAINT payments_invoice_id_fkey "
        "FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE"
    )
