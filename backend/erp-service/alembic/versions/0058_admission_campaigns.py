"""Admission campaigns: a named push for enquiries (a newspaper ad, a hoarding, a
school fair, a social media drive), its dates and what it cost.

An enquiry names the campaign it came from in ``extra.lead.campaign_id``; the
admission analytics count each campaign's leads and admissions against its cost.

Revision ID: 0058_admission_campaigns
Revises: 0057_admission_payments
Create Date: 2026-10-13
"""
from alembic import op

revision = "0058_admission_campaigns"
down_revision = "0057_admission_payments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS admission_campaigns (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            name varchar(120) NOT NULL,
            channel varchar(40) NOT NULL DEFAULT 'other',
            start_on date,
            end_on date,
            cost numeric(12,2) NOT NULL DEFAULT 0,
            notes text,
            active boolean NOT NULL DEFAULT true,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_admission_campaign_name UNIQUE (school_id, name),
            CONSTRAINT ck_admission_campaign_cost CHECK (cost >= 0)
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('admission_campaigns')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS admission_campaigns CASCADE")
