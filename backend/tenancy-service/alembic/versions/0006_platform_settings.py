"""Platform-wide settings store for the super-admin control plane.

The Settings screen had no backing store at all: every field was hardcoded and
every save button only raised a toast. A client method for
``/api/tenancy/platform-settings/{key}`` existed but pointed at a route that was
never built. This adds the table behind it.

Deliberately NOT tenant-scoped — these configure the platform, not a school —
so there is no ``school_id`` column and no RLS policy. Access is gated at the
route by the superadmin role.

Revision ID: 0006_platform_settings
Revises: 0005_admin_role_to_principal
Create Date: 2026-08-19
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0006_platform_settings"
down_revision = "0005_admin_role_to_principal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "platform_settings",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("platform_settings")
