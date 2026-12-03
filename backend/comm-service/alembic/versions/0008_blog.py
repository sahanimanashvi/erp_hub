"""blog_sections + blog_posts + blog_images — the skolarbot.com blog.

Written from the website's key-gated /admin/blog and read by /blog. Platform
content like marketing_leads: no school_id, no RLS.

Revision ID: 0008_blog
Revises: 0007_lead_utm_content_fbclid
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0008_blog"
down_revision = "0007_lead_utm_content_fbclid"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "blog_sections",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("slug", sa.String(80), nullable=False, unique=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "blog_posts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("slug", sa.String(120), nullable=False, unique=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("excerpt", sa.String(400), nullable=False, server_default=""),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("section_id", postgresql.UUID(as_uuid=True),
                  sa.ForeignKey("blog_sections.id", ondelete="SET NULL"), nullable=True),
        sa.Column("cover_image", sa.String(500), nullable=False, server_default=""),
        sa.Column("author_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("author_role", sa.String(120), nullable=False, server_default=""),
        sa.Column("tags", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("status", sa.String(12), nullable=False, server_default="draft"),
        sa.Column("featured", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_blog_posts_section_id", "blog_posts", ["section_id"])
    op.create_index("ix_blog_posts_status", "blog_posts", ["status"])
    op.create_index("ix_blog_posts_published_at", "blog_posts", ["published_at"])
    op.create_table(
        "blog_images",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("content_type", sa.String(40), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("blog_images")
    op.drop_index("ix_blog_posts_published_at", "blog_posts")
    op.drop_index("ix_blog_posts_status", "blog_posts")
    op.drop_index("ix_blog_posts_section_id", "blog_posts")
    op.drop_table("blog_posts")
    op.drop_table("blog_sections")
