"""Safe default AI allowances; "no limit" becomes an explicit -1.

A plan's ai_monthly_tokens and ai_user_monthly_tokens defaulted to 0, and 0
meant "no cap": the three seeded plans, and any plan nobody had typed a number
into, gave their schools unmetered AI. A plan now starts with 5,000,000 tokens
a month per school and 200,000 per person (app.policy), and no limit is -1,
which only a super admin sets.

Plans holding 0 move to the defaults: nobody chose "no limit" for them, it was
only the absence of a number. Schools' own overrides are left alone: there,
0 is the console's "No limit", picked on purpose.

Revision ID: 0005_ai_allowance_defaults
Revises: 0004_school_payments
Create Date: 2026-12-04
"""

from alembic import op

revision = "0005_ai_allowance_defaults"
down_revision = "0004_school_payments"
branch_labels = None
depends_on = None

# Frozen here, not read from app.policy: a migration must mean the same thing
# whenever it runs.
_SCHOOL = 5_000_000
_PERSON = 200_000


def upgrade() -> None:
    op.execute(f"ALTER TABLE cp_plans ALTER COLUMN ai_monthly_tokens SET DEFAULT {_SCHOOL}")
    op.execute(f"ALTER TABLE cp_plans ALTER COLUMN ai_user_monthly_tokens SET DEFAULT {_PERSON}")
    op.execute(f"UPDATE cp_plans SET ai_monthly_tokens = {_SCHOOL}, updated_at = now() "
               "WHERE ai_monthly_tokens = 0")
    op.execute(f"UPDATE cp_plans SET ai_user_monthly_tokens = {_PERSON}, updated_at = now() "
               "WHERE ai_user_monthly_tokens = 0")


def downgrade() -> None:
    # Back to 0 = no cap, for the explicit no-limit plans too (the old code
    # reads -1 as a cap already reached). The defaults set above stay as numbers.
    op.execute("UPDATE cp_plans SET ai_monthly_tokens = 0 WHERE ai_monthly_tokens < 0")
    op.execute("UPDATE cp_plans SET ai_user_monthly_tokens = 0 WHERE ai_user_monthly_tokens < 0")
    op.execute("ALTER TABLE cp_plans ALTER COLUMN ai_monthly_tokens SET DEFAULT 0")
    op.execute("ALTER TABLE cp_plans ALTER COLUMN ai_user_monthly_tokens SET DEFAULT 0")
