"""Drop the marketing website's tables: this repository is the ERP only.

The public website (its demo form, visit log, blog, and visitor pop-ups) is a
separate project with its own backend. The routes that wrote and read these
tables are gone from here, so they would only ever be empty or stale.

Revision ID: 0014_drop_marketing
Revises: 0013_message_safety
"""

from alembic import op

revision = "0014_drop_marketing"
down_revision = "0013_message_safety"
branch_labels = None
depends_on = None

# Children before parents (blog_posts and blog_writers point at blog_sections);
# CASCADE covers anything else that leans on them.
_TABLES = (
    "blog_exit_feedback",
    "portal_visitors",
    "blog_subscribers",
    "blog_writers",
    "blog_images",
    "blog_posts",
    "blog_sections",
    "site_events",
    "marketing_leads",
)


def upgrade() -> None:
    for table in _TABLES:
        op.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')


def downgrade() -> None:
    raise NotImplementedError(
        "The marketing tables left with their code. Restore a backup taken before "
        "0014_drop_marketing to get their rows back."
    )
