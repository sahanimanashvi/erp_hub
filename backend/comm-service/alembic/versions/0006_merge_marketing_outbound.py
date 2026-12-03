"""Join the two 0005 heads — marketing_leads/site_events and outbound_messages.

Both were written against 0004_device_tokens on different branches in the
same week: the website's marketing tables here, the portal's outbound
message ledger upstream. Neither touches the other's tables, so the join
is empty; it exists so ``alembic upgrade head`` has one head to reach.

Revision ID: 0006_merge_marketing_outbound
Revises: 0005_marketing, 0005_outbound_messages
Create Date: 2026-09-16
"""

revision = "0006_merge_marketing_outbound"
down_revision = ("0005_marketing", "0005_outbound_messages")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
