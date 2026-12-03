"""marketing_leads + site_events — the website's demo requests and visit log.

Demo requests were only ever emailed to the sales inbox, so the platform could
not answer "how many this month, from where". And "how many people visited the
site" lived only in GA4, which nobody on the platform can query without a
Google service account. These two tables give the super-admin's Marketing page
first-party answers: every demo request with its attribution, and every page
view / download / form event the site's own tracker sends.

Neither table is tenant-scoped (no school_id, no RLS): a prospect is not a
tenant yet, and a visit belongs to no school.

Revision ID: 0005_marketing
Revises: 0004_device_tokens
Create Date: 2026-09-16
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005_marketing"
down_revision = "0004_device_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "marketing_leads",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("school", sa.String(200), nullable=False),
        sa.Column("phone", sa.String(40), nullable=False, server_default=""),
        sa.Column("message", sa.Text(), nullable=False, server_default=""),
        sa.Column("whatsapp_consent", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("consent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source_path", sa.String(300), nullable=False, server_default=""),
        sa.Column("referrer", sa.String(300), nullable=False, server_default=""),
        sa.Column("utm_source", sa.String(100), nullable=False, server_default=""),
        sa.Column("utm_medium", sa.String(100), nullable=False, server_default=""),
        sa.Column("utm_campaign", sa.String(150), nullable=False, server_default=""),
        sa.Column("visitor_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("emailed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("inbox", sa.String(300), nullable=False, server_default=""),
    )
    op.create_index("ix_marketing_leads_created_at", "marketing_leads", ["created_at"])
    op.create_index("ix_marketing_leads_visitor_id", "marketing_leads", ["visitor_id"])

    op.create_table(
        "site_events",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("ts", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("event", sa.String(64), nullable=False),
        sa.Column("path", sa.String(300), nullable=False, server_default=""),
        sa.Column("referrer_host", sa.String(200), nullable=False, server_default=""),
        sa.Column("utm_source", sa.String(100), nullable=False, server_default=""),
        sa.Column("utm_medium", sa.String(100), nullable=False, server_default=""),
        sa.Column("utm_campaign", sa.String(150), nullable=False, server_default=""),
        sa.Column("visitor_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("session_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("device", sa.String(16), nullable=False, server_default=""),
        sa.Column("props", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default="{}"),
    )
    op.create_index("ix_site_events_ts", "site_events", ["ts"])
    op.create_index("ix_site_events_event", "site_events", ["event"])
    op.create_index("ix_site_events_visitor_id", "site_events", ["visitor_id"])
    # The summary groups by day and event; this covers both without a scan.
    op.create_index("ix_site_events_event_ts", "site_events", ["event", "ts"])


def downgrade() -> None:
    op.drop_index("ix_site_events_event_ts", table_name="site_events")
    op.drop_index("ix_site_events_visitor_id", table_name="site_events")
    op.drop_index("ix_site_events_event", table_name="site_events")
    op.drop_index("ix_site_events_ts", table_name="site_events")
    op.drop_table("site_events")
    op.drop_index("ix_marketing_leads_visitor_id", table_name="marketing_leads")
    op.drop_index("ix_marketing_leads_created_at", table_name="marketing_leads")
    op.drop_table("marketing_leads")
