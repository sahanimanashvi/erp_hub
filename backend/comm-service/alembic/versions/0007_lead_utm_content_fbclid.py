"""marketing_leads.utm_content + fbclid — which ad and which click a lead came from.

utm_campaign says which campaign; utm_content is how Meta and Google ads say
which ad inside it, and fbclid is the click itself. Both come from the URL the
visitor landed on (lib/track.ts attribution()).

Revision ID: 0007_lead_utm_content_fbclid
Revises: 0006_merge_marketing_outbound
Create Date: 2026-09-28
"""
import sqlalchemy as sa
from alembic import op

revision = "0007_lead_utm_content_fbclid"
down_revision = "0006_merge_marketing_outbound"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("marketing_leads", sa.Column("utm_content", sa.String(150), nullable=False, server_default=""))
    op.add_column("marketing_leads", sa.Column("fbclid", sa.String(500), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("marketing_leads", "fbclid")
    op.drop_column("marketing_leads", "utm_content")
