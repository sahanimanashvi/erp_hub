"""Plans pick their ERP modules.

``cp_plans.modules`` lists the module keys a plan includes (catalog:
skolar_common.modules). NULL means every module, including ones added later,
so every existing plan keeps giving its schools everything until someone edits
it. An empty list is a real choice: the core ERP and nothing else.

Revision ID: 0002_plan_modules
Revises: 0001_control_plane
Create Date: 2026-09-24
"""

from alembic import op

revision = "0002_plan_modules"
down_revision = "0001_control_plane"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE cp_plans ADD COLUMN IF NOT EXISTS modules jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE cp_plans DROP COLUMN IF EXISTS modules")
