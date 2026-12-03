"""Drop demo_visitors: the website's demo door is not part of the ERP.

It recorded who asked to try the public demo (the website's /demo page, a
separate project now). Its route is gone from here, so nothing writes it.

Revision ID: 0005_drop_demo_visitors
Revises: 0004_two_factor
"""

from alembic import op

revision = "0005_drop_demo_visitors"
down_revision = "0004_two_factor"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DROP TABLE IF EXISTS demo_visitors CASCADE")


def downgrade() -> None:
    raise NotImplementedError(
        "demo_visitors left with its code. Restore a backup taken before "
        "0005_drop_demo_visitors to get its rows back."
    )
