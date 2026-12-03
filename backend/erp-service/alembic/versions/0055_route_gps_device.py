"""A bus route names its GPS tracker in Traccar.

The tracking screens read each bus's newest position from Traccar
(app/services/traccar.py) by the device's identifier — its IMEI, or the id the
Traccar Client app shows on the driver's phone. Nullable: a bus with no tracker
keeps the office's manual position entry.

Revision ID: 0055_route_gps_device
Revises: 0054_merge_rls_gaps
Create Date: 2026-10-06
"""
from alembic import op

revision = "0055_route_gps_device"
down_revision = "0054_merge_rls_gaps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE transport_routes ADD COLUMN IF NOT EXISTS gps_device_id varchar(64)")


def downgrade() -> None:
    op.execute("ALTER TABLE transport_routes DROP COLUMN IF EXISTS gps_device_id")
