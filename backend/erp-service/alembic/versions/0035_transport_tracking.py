"""transport_pings — live vehicle positions behind the tracking screens.

Transport already knew its routes, vehicles and which student boards at which
stop, but nothing recorded where a bus actually *is*, so a school could publish a
timetable and still not answer "has it left yet?". A ping is one position report
from a vehicle: coordinates, speed, and when it was taken.

Append-only on purpose. The screens read the newest row per route, but a history
is what makes "the bus was 20 minutes late three days running" answerable later,
and throwing it away at write time would close that off.

Revision ID: 0035_transport_tracking
Revises: 0034_exam_manage
Create Date: 2026-08-18
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0035_transport_tracking"
down_revision = "0034_exam_manage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "transport_pings",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("route_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("transport_routes.id", ondelete="CASCADE"), nullable=False, index=True),
        # Denormalised so a ping still reads correctly after a route is given a
        # different vehicle — the trace is a record of what happened.
        sa.Column("vehicle_no", sa.String(32)),
        sa.Column("lat", sa.Numeric(9, 6), nullable=False),
        sa.Column("lng", sa.Numeric(9, 6), nullable=False),
        sa.Column("speed_kmph", sa.Numeric(5, 1)),
        sa.Column("heading_deg", sa.Integer()),
        # Which stop on the route the vehicle has most recently passed, when the
        # device reports it. Lets a parent see progress without any map at all.
        sa.Column("last_stop", sa.String(128)),
        sa.Column("occupancy", sa.Integer()),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_transport_pings_route_time", "transport_pings", ["route_id", "recorded_at"])
    # The helper 0003 installed — same isolation every other ERP table uses.
    op.execute("SELECT tenant_rls_policy('transport_pings')")


def downgrade() -> None:
    op.drop_index("ix_transport_pings_route_time", table_name="transport_pings")
    op.drop_table("transport_pings")
