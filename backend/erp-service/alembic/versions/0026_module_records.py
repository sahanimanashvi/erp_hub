"""Generic per-module record store — powers the list-style modules (visitors,
inventory, hostel, events, notices, gallery, work-allocation, …) with real
persistence + CRUD, without a bespoke table each.

Revision ID: 0026_module_records
Revises: 0025_staff_loans
Create Date: 2026-08-09
"""
from alembic import op

revision = "0026_module_records"
down_revision = "0025_staff_loans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS module_records (
            id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id  uuid NOT NULL,
            module     varchar(48) NOT NULL,
            data       jsonb NOT NULL DEFAULT '{}',
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_module_records_school_module ON module_records (school_id, module, created_at DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS module_records")
