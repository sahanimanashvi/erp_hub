"""The stop where a student gets off the bus (Principal BUG-353).

A student on a route had one stop, where they board; the return trip could not
say where they are set down, which for many children is a different stop
(a grandparent's house, a day-care). ``drop_stop_name`` holds it, by the
route's own spelling, as ``stop_name`` does for boarding.

Additive and nullable: every existing assignment reads as dropped where it
boards, which is what the screens show for a blank value.

Revision ID: 0085_transport_drop_stop
Revises: 0084_student_record_attachments
Create Date: 2026-11-16
"""
from alembic import op

revision = "0085_transport_drop_stop"
down_revision = "0084_student_record_attachments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE transport_assignments ADD COLUMN IF NOT EXISTS drop_stop_name varchar(128)")


def downgrade() -> None:
    op.execute("ALTER TABLE transport_assignments DROP COLUMN IF EXISTS drop_stop_name")
