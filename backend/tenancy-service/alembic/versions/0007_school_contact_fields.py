"""School contact + location fields, and a trial lifecycle state.

The Add-School form has always collected a contact phone, a city and a street
address, and offered "Trial" as the tenant's starting state. None of it could be
stored: the school record carried only id/name/slug/status/plan, so all three
text fields were discarded on submit and a tenant explicitly onboarded as Trial
was saved as active. That is why every tenant profile showed "—" for a phone
somebody had actually typed.

Nullable columns with no backfill: existing tenants genuinely have no phone or
address on record, and inventing one would be worse than an honest blank.

Revision ID: 0007_school_contact_fields
Revises: 0006_platform_settings
Create Date: 2026-09-09
"""
import sqlalchemy as sa
from alembic import op

revision = "0007_school_contact_fields"
down_revision = "0006_platform_settings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schools", sa.Column("phone", sa.String(32), nullable=True))
    op.add_column("schools", sa.Column("city", sa.String(120), nullable=True))
    op.add_column("schools", sa.Column("address", sa.String(500), nullable=True))
    # The activity log is queried "newest first, one page at a time" on every
    # load of the Security screen and by the compliance export. Without this it
    # is a full sort of the table each time.
    op.create_index(
        "ix_activity_logs_created_at", "activity_logs", [sa.text("created_at DESC")]
    )


def downgrade() -> None:
    op.drop_index("ix_activity_logs_created_at", table_name="activity_logs")
    op.drop_column("schools", "address")
    op.drop_column("schools", "city")
    op.drop_column("schools", "phone")
