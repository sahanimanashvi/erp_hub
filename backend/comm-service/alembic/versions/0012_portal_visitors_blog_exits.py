"""portal_visitors + blog_exit_feedback — two small public forms.

* ``portal_visitors``: who a visitor says they are in the pop-up on a portal
  page (name, email or phone, and whether they are a principal, teacher,
  parent or other), with which portal and page it was.
* ``blog_exit_feedback``: the reason a reader gives, in the form that opens
  when they go back from a blog post, and anything they typed.

Platform-level like marketing_leads and blog_subscribers: no school_id, no RLS.
Both are listed on skolarbot.com/admin behind the marketing access key.
Additive only: two new tables, nothing existing changes.

Revision ID: 0012_portal_visitors_blog_exits
Revises: 0011_message_features
Create Date: 2026-11-23
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0012_portal_visitors_blog_exits"
down_revision = "0011_message_features"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "portal_visitors",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False, server_default=""),
        # One of email or phone is given; the other stays empty.
        sa.Column("email", sa.String(254), nullable=False, server_default=""),
        sa.Column("phone", sa.String(20), nullable=False, server_default=""),
        sa.Column("role", sa.String(20), nullable=False, server_default=""),
        sa.Column("portal", sa.String(20), nullable=False),
        sa.Column("path", sa.String(300), nullable=False, server_default=""),
        sa.Column("visitor_id", sa.String(64), nullable=False, server_default=""),
    )
    op.create_index("ix_portal_visitors_created_at", "portal_visitors", ["created_at"])
    op.create_table(
        "blog_exit_feedback",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("post_slug", sa.String(120), nullable=False, server_default=""),
        sa.Column("reason", sa.String(32), nullable=False),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("visitor_id", sa.String(64), nullable=False, server_default=""),
    )
    op.create_index("ix_blog_exit_feedback_created_at", "blog_exit_feedback", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_blog_exit_feedback_created_at", table_name="blog_exit_feedback")
    op.drop_table("blog_exit_feedback")
    op.drop_index("ix_portal_visitors_created_at", table_name="portal_visitors")
    op.drop_table("portal_visitors")
