"""Payslips carry their lines: each earning and deduction, what the employer
contributes (PF, pension, ESI), the days paid and unpaid, and any arrears.

All additive with defaults, so every payslip already issued reads as before
(no lines: its basic, allowances and deductions are the whole story).

Revision ID: 0060_payslip_lines
Revises: 0059_geo_places
Create Date: 2026-10-13
"""
from alembic import op

revision = "0060_payslip_lines"
down_revision = "0059_geo_places"
branch_labels = None
depends_on = None

COLUMNS = [
    "ADD COLUMN IF NOT EXISTS lines jsonb NOT NULL DEFAULT '[]'::jsonb",
    "ADD COLUMN IF NOT EXISTS employer jsonb NOT NULL DEFAULT '{}'::jsonb",
    "ADD COLUMN IF NOT EXISTS gross numeric(12,2)",
    "ADD COLUMN IF NOT EXISTS working_days integer",
    "ADD COLUMN IF NOT EXISTS paid_days numeric(6,2)",
    "ADD COLUMN IF NOT EXISTS lop_days numeric(6,2) NOT NULL DEFAULT 0",
    "ADD COLUMN IF NOT EXISTS arrears numeric(12,2) NOT NULL DEFAULT 0",
]


def upgrade() -> None:
    for c in COLUMNS:
        op.execute(f"ALTER TABLE payslips {c}")


def downgrade() -> None:
    for c in ("lines", "employer", "gross", "working_days", "paid_days", "lop_days", "arrears"):
        op.execute(f"ALTER TABLE payslips DROP COLUMN IF EXISTS {c}")
