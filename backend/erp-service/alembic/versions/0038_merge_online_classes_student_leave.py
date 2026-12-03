"""Rejoin the two 0037 revisions into one history.

`0037_online_classes` and `0037_student_leave` were authored on separate branches
and both chain off 0036, so alembic sees two heads and refuses to upgrade.
Neither touches the other's tables — one adds online_classes, the other student
leave — so there is nothing to reconcile in the schema. This is a pure merge
point: it exists so the chain has a single head again.

Revision ID: 0038_merge_heads
Revises: 0037_online_classes, 0037_student_leave
"""
from alembic import op
import sqlalchemy as sa


revision = "0038_merge_heads"
down_revision = ('0037_online_classes', '0037_student_leave')
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
