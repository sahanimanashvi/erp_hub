"""Drivers who sign in, the trips they run, and "bus is near" alerts to parents.

  transport_routes.driver_staff_id   the staff member (with a login) who drives the
                                     route; driver_name / driver_phone stay as typed
  transport_trips                    one run of a route by its driver (a morning
                                     pickup or an afternoon drop), from start to end;
                                     the driver's phone sends the bus's position while
                                     a trip is running
  transport_stop_alerts              each "bus is near your stop" message sent on a
                                     trip, so a stop is told once per trip

Revision ID: 0066_transport_driver
Revises: 0065_period_attendance
Create Date: 2026-10-13
"""
from alembic import op

revision = "0066_transport_driver"
down_revision = "0065_period_attendance"
branch_labels = None
depends_on = None

DDL = [
    "ALTER TABLE transport_routes ADD COLUMN IF NOT EXISTS driver_staff_id uuid REFERENCES staff(id) ON DELETE SET NULL",
    """
    CREATE TABLE IF NOT EXISTS transport_trips (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        route_id uuid NOT NULL REFERENCES transport_routes(id) ON DELETE CASCADE,
        driver_staff_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        direction varchar(8) NOT NULL DEFAULT 'pickup',
        started_at timestamptz NOT NULL DEFAULT now(),
        ended_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_transport_trip_direction CHECK (direction IN ('pickup','drop'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS transport_stop_alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        trip_id uuid NOT NULL REFERENCES transport_trips(id) ON DELETE CASCADE,
        route_id uuid NOT NULL REFERENCES transport_routes(id) ON DELETE CASCADE,
        stop_name varchar(128) NOT NULL,
        distance_m integer,
        recipients integer NOT NULL DEFAULT 0,
        sent_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_transport_stop_alert UNIQUE (trip_id, stop_name)
    )
    """,
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for t in ("transport_trips", "transport_stop_alerts"):
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    # One running trip per route at a time.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_transport_trip_open ON transport_trips (route_id) WHERE ended_at IS NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_transport_alerts_sent ON transport_stop_alerts (school_id, sent_at DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS transport_stop_alerts CASCADE")
    op.execute("DROP TABLE IF EXISTS transport_trips CASCADE")
    op.execute("ALTER TABLE transport_routes DROP COLUMN IF EXISTS driver_staff_id")
