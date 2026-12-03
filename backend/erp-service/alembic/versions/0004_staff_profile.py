"""Add a JSONB profile document to staff for the rich teacher/staff form.

Holds the extended fields captured by the Add Teacher form (gender, DOB,
address, department, employment type, joining date, subjects/classes/sections,
permissions, payroll, …) while the core identity fields stay as columns.

Revision ID: 0004_staff_profile
Revises: 0003_setup_module
Create Date: 2026-07-13
"""
from alembic import op

revision = "0004_staff_profile"
down_revision = "0003_setup_module"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE staff ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE staff DROP COLUMN IF EXISTS profile")
