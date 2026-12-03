"""Salary revisions can be undone, and Assign Salary Structure is kept in their history.

  undone_at / undone_by  a revision taken back (Salary Revisions > History >
                         Undo): the employee is back on the pay before it, it
                         pays no arrears, and it stays listed as undone
  previous_pay           what the revision replaced besides the components
                         (pay scale, last revision date), so Undo restores it;
                         null on a revision saved before this
  kind 'structure'       a pay change made on Assign Salary Structure for an
                         employee who already had a structure (no arrears)

Additive: existing rows read as not undone.

Revision ID: 0088_salary_revision_undo
Revises: 0087_migration_batch_file
Create Date: 2026-11-30
"""
from alembic import op

revision = "0088_salary_revision_undo"
down_revision = "0087_migration_batch_file"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE salary_revisions ADD COLUMN IF NOT EXISTS undone_at timestamptz")
    op.execute("ALTER TABLE salary_revisions ADD COLUMN IF NOT EXISTS undone_by uuid")
    op.execute("ALTER TABLE salary_revisions ADD COLUMN IF NOT EXISTS previous_pay jsonb")
    op.execute("ALTER TABLE salary_revisions DROP CONSTRAINT IF EXISTS ck_salary_revision_kind")
    op.execute(
        "ALTER TABLE salary_revisions ADD CONSTRAINT ck_salary_revision_kind "
        "CHECK (kind IN ('increment','promotion','revision','scale','structure'))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE salary_revisions DROP CONSTRAINT IF EXISTS ck_salary_revision_kind")
    op.execute("UPDATE salary_revisions SET kind = 'revision' WHERE kind = 'structure'")
    op.execute(
        "ALTER TABLE salary_revisions ADD CONSTRAINT ck_salary_revision_kind "
        "CHECK (kind IN ('increment','promotion','revision','scale'))"
    )
    op.execute("ALTER TABLE salary_revisions DROP COLUMN IF EXISTS previous_pay")
    op.execute("ALTER TABLE salary_revisions DROP COLUMN IF EXISTS undone_by")
    op.execute("ALTER TABLE salary_revisions DROP COLUMN IF EXISTS undone_at")
