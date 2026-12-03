"""ai_usage.status / error — so a refused AI call leaves a row.

The AI specification requires every call to land in the ledger "including
refusals" (§2.1), and says why (§9): "why did AI stop for this school" must be
answerable from data. Until now it was not answerable for the refusals that
matter most, because the school server decides them itself — a group the plan
leaves out, an exhausted allowance, a feature on the won't-build list — and a
call refused locally never reaches the gateway that would have recorded it.
There was also nowhere to put one: the table had no status.

Existing rows are successes or degrades, so they backfill to 'ok'. Spend is
summed over status='ok' from here on, which is what the specification says
(§9) and what stops a month of refusals reading as a month of spend.

Revision ID: 0007_usage_status
Revises: 0006_tutor_files
Create Date: 2026-09-26
"""
from alembic import op

revision = "0007_usage_status"
down_revision = "0006_tutor_files"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS status varchar(12) NOT NULL DEFAULT 'ok'")
    op.execute("ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS error text")
    # The two questions asked of this table: what did a school spend (ok rows
    # only) and why did AI stop for it (refused rows, newest first).
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ai_usage_school_status_created "
        "ON ai_usage (school_id, status, created_at DESC)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_ai_usage_school_status_created")
    op.execute("ALTER TABLE ai_usage DROP COLUMN IF EXISTS error")
    op.execute("ALTER TABLE ai_usage DROP COLUMN IF EXISTS status")
