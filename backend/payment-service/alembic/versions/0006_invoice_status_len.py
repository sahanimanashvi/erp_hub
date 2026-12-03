"""Room in invoices.status for "partially_refunded".

The fee engine marks an invoice partially_refunded once part of what was paid has
been given back, but the column held twelve characters, so marking such a refund
paid failed outright (the status, eighteen characters, did not fit). Widening the
column keeps every existing value as it is.

Revision ID: 0006_invoice_status_len
Revises: 0005_cheques_gst_imprest
Create Date: 2026-10-13
"""
from alembic import op

revision = "0006_invoice_status_len"
down_revision = "0005_cheques_gst_imprest"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE invoices ALTER COLUMN status TYPE varchar(24)")


def downgrade() -> None:
    op.execute("ALTER TABLE invoices ALTER COLUMN status TYPE varchar(12)")
