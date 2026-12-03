"""blog_subscribers — emails left in the blog's "Stay updated" box.

Platform content like the rest of the blog: no school_id, no RLS. One row per
address (stored lower-cased). The super admin lists and exports them from the
blog editor; nothing sends to them yet.

Revision ID: 0010_blog_subscribers
Revises: 0009_blog_writers
Create Date: 2026-11-03
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0010_blog_subscribers"
down_revision = "0009_blog_writers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "blog_subscribers",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("email", sa.String(320), nullable=False, unique=True),
        sa.Column("source_path", sa.String(300), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("blog_subscribers")
