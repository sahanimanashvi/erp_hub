"""blog_writers, and who wrote each blog post.

The editor was opened by the marketing team's shared access key, so anyone who
had the key could publish and nothing said who had. Writers now sign in with
their own login; this table is the list of logins the super admin has let in.

blog_posts gains created_by / updated_by: the writer's auth user id and email. Platform content like
the rest of the blog: no school_id, no RLS.

Revision ID: 0009_blog_writers
Revises: 0008_blog
Create Date: 2026-11-03
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009_blog_writers"
down_revision = "0008_blog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "blog_writers",
        sa.Column("user_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("full_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("added_by", sa.String(320), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.add_column("blog_posts", sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("blog_posts", sa.Column("created_by_email", sa.String(320), nullable=False, server_default=""))
    op.add_column("blog_posts", sa.Column("updated_by", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("blog_posts", sa.Column("updated_by_email", sa.String(320), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("blog_posts", "updated_by_email")
    op.drop_column("blog_posts", "updated_by")
    op.drop_column("blog_posts", "created_by_email")
    op.drop_column("blog_posts", "created_by")
    op.drop_table("blog_writers")
