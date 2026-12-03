"""Add a JSONB profile document to students for the rich Add Student form.

Holds the extended admission fields captured by the Add Student form (blood
group, category, nationality, religion, id no., admission type, previous school,
address, contact, email, parent/guardian details, …) while the core identity
fields stay as columns — mirrors the staff.profile pattern.

Revision ID: 0006_student_profile
Revises: 0005_user_preferences
Create Date: 2026-07-16
"""
from alembic import op

revision = "0006_student_profile"
down_revision = "0005_user_preferences"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE students ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE students DROP COLUMN IF EXISTS profile")
