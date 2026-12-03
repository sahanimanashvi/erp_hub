"""Transport module — bus routes + per-student assignment.

Revision ID: 0022_transport
Revises: 0021_material_category
Create Date: 2026-08-08
"""
from alembic import op

revision = "0022_transport"
down_revision = "0021_material_category"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS transport_routes (
            id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id    uuid NOT NULL,
            name         varchar(128) NOT NULL,
            vehicle_no   varchar(32),
            driver_name  varchar(128),
            driver_phone varchar(32),
            stops        jsonb NOT NULL DEFAULT '[]',
            fare         integer NOT NULL DEFAULT 0,
            is_active    boolean NOT NULL DEFAULT true,
            created_at   timestamptz NOT NULL DEFAULT now(),
            updated_at   timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_transport_routes_school ON transport_routes (school_id)")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS transport_assignments (
            id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id  uuid NOT NULL,
            student_id uuid NOT NULL,
            route_id   uuid NOT NULL,
            stop_name  varchar(128),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_transport_assign_student ON transport_assignments (student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_transport_assign_route ON transport_assignments (route_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS transport_assignments")
    op.execute("DROP TABLE IF EXISTS transport_routes")
