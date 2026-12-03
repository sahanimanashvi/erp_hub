"""announcements.starts_on / ends_on — the notice board's display window.

The principal's Notice Board asks for a start and end date and promises the
notice "will display when start date will match". Nothing backed that: the page
wrote to the generic module-records store, and the announcements table — the one
students, parents and staff actually read — had no dates at all.

Both columns are nullable and default to NULL, which means "always visible", so
every announcement written before this migration keeps behaving exactly as it
did. The window is enforced for readers only; an author still sees their own
notice outside its window, otherwise scheduling one would look like losing it.

Revision ID: 0003_notice_window
Revises: 0002_teacher_feedback
Create Date: 2026-08-18
"""
import sqlalchemy as sa
from alembic import op

revision = "0003_notice_window"
down_revision = "0002_teacher_feedback"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("announcements", sa.Column("starts_on", sa.Date(), nullable=True))
    op.add_column("announcements", sa.Column("ends_on", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("announcements", "ends_on")
    op.drop_column("announcements", "starts_on")
