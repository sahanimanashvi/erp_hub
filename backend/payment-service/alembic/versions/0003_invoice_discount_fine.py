"""Discount + late fine on an invoice.

``amount`` stays the NET payable (what every portal already treats as the bill),
so nothing that computes ``amount - amount_paid`` changes. The two new columns
are informational: how much was knocked off (bulk / per-invoice discount) and how
much late fine was added, so a fee summary can show gross, discount, fine and
balance side by side.

Revision ID: 0003_invoice_discount_fine
Revises: 0002_fee_submissions
Create Date: 2026-09-15
"""
from alembic import op

revision = "0003_invoice_discount_fine"
down_revision = "0002_fee_submissions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount numeric(10,2) NOT NULL DEFAULT 0")
    op.execute("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS fine numeric(10,2) NOT NULL DEFAULT 0")


def downgrade() -> None:
    op.execute("ALTER TABLE invoices DROP COLUMN IF EXISTS fine")
    op.execute("ALTER TABLE invoices DROP COLUMN IF EXISTS discount")
