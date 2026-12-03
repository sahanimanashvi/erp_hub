"""Payments schools make to the platform for their subscription.

One row per payment, entered by the super admin on the school's profile
(Super Admin > Schools > a school > Payments). Amounts are in minor units
(paise), as plan prices are. Schools never see this table.

Revision ID: 0004_school_payments
Revises: 0003_three_plans
Create Date: 2026-11-30
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0004_school_payments"
down_revision = "0003_three_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cp_school_payments",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "school_id",
            UUID(as_uuid=True),
            sa.ForeignKey("cp_schools.school_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False, server_default="INR"),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("period_start", sa.Date()),
        sa.Column("period_end", sa.Date()),
        sa.Column("method", sa.String(16), nullable=False, server_default="bank"),
        sa.Column("reference", sa.String(120)),
        sa.Column("note", sa.Text()),
        sa.Column("recorded_by", sa.String(320)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_cp_school_payments_amount_positive"),
        sa.CheckConstraint(
            "period_end IS NULL OR period_start IS NULL OR period_end >= period_start",
            name="ck_cp_school_payments_period_order",
        ),
    )
    op.create_index("ix_cp_school_payments_school_id", "cp_school_payments", ["school_id"])


def downgrade() -> None:
    op.drop_index("ix_cp_school_payments_school_id", table_name="cp_school_payments")
    op.drop_table("cp_school_payments")
