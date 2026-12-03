"""Per-school ERP modules, as the central control plane last set them.

The control plane decides which ERP modules a plan includes (library,
transport, fees, hostel, ...; the catalog is skolar_common.modules) and pushes
the school's list into ``schools.modules``. The backend refuses calls to a
module that is not on the list, and the portals hide its pages.

NULL means "every module": the school behaves exactly as before this column
existed.

Revision ID: 0009_school_modules
Revises: 0008_school_ai_policy
Create Date: 2026-09-24
"""
from alembic import op

revision = "0009_school_modules"
down_revision = "0008_school_ai_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE schools ADD COLUMN IF NOT EXISTS modules jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE schools DROP COLUMN IF EXISTS modules")
