"""Whether a tenant is a school or a college.

The super admin chooses it when the institution is set up. Every portal reads it
at sign-in: a school sees the school ERP, a college the college ERP (programmes,
semesters, credits and the rest). Every existing tenant is a school, which is what
the default says.

Revision ID: 0010_institution_type
Revises: 0009_school_modules
Create Date: 2026-10-14
"""
from alembic import op

revision = "0010_institution_type"
down_revision = "0009_school_modules"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE schools ADD COLUMN IF NOT EXISTS institution_type varchar(10) NOT NULL DEFAULT 'school'")
    op.execute("ALTER TABLE schools DROP CONSTRAINT IF EXISTS ck_school_institution_type")
    op.execute("ALTER TABLE schools ADD CONSTRAINT ck_school_institution_type CHECK (institution_type IN ('school','college'))")


def downgrade() -> None:
    op.execute("ALTER TABLE schools DROP CONSTRAINT IF EXISTS ck_school_institution_type")
    op.execute("ALTER TABLE schools DROP COLUMN IF EXISTS institution_type")
