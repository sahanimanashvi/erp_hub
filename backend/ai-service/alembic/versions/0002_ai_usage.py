"""ai_usage — one row per AI request, so cost can be measured rather than guessed.

The AI Opportunity Review makes cost the binding constraint (§1: "at Rs. 49 per
student per year, every AI query costs real money to run, so how much we spend on
inference basically decides what's affordable") and asks in §2 "what does the AI
currently cost to run per student, per year, compared to the Rs. 49 we charge?".

That question was unanswerable: nothing recorded a single AI call. This ledger
records every one — which school, which feature, which model, tokens in/out,
whether it was served from cache, and the estimated cost. §9's "track cost per
feature so we're sequencing by value and running cost together" is a GROUP BY
over this table.

``cost_micros`` is an integer in millionths of the currency unit: money in float
columns drifts, and per-call costs are far below one paisa.

Revision ID: 0002_ai_usage
Revises: 0001_ai_core
Create Date: 2026-07-21
"""
from alembic import op

revision = "0002_ai_usage"
down_revision = "0001_ai_core"
branch_labels = None
depends_on = None

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS ai_usage (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id    uuid NOT NULL,
        feature      varchar(64) NOT NULL,
        model        varchar(80) NOT NULL,
        provider     varchar(32) NOT NULL,
        tokens_in    integer NOT NULL DEFAULT 0,
        tokens_out   integer NOT NULL DEFAULT 0,
        cost_micros  bigint NOT NULL DEFAULT 0,
        cached       boolean NOT NULL DEFAULT false,
        degraded     boolean NOT NULL DEFAULT false,
        actor_id     varchar,
        created_at   timestamptz NOT NULL DEFAULT now()
    )
    """,
    # The two reads: a school's spend this month (budget check, on every request)
    # and cost broken down by feature (the §9 sequencing question).
    "CREATE INDEX IF NOT EXISTS ix_ai_usage_school_created ON ai_usage (school_id, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS ix_ai_usage_school_feature ON ai_usage (school_id, feature)",
    "ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY",
    "ALTER TABLE ai_usage FORCE ROW LEVEL SECURITY",
    "DROP POLICY IF EXISTS tenant_isolation ON ai_usage",
    """
    CREATE POLICY tenant_isolation ON ai_usage
    USING (
        school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        OR current_setting('app.bypass_rls', true) = 'on'
    )
    WITH CHECK (
        school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        OR current_setting('app.bypass_rls', true) = 'on'
    )
    """,
]


def upgrade() -> None:
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON ai_usage")
    op.execute("DROP TABLE IF EXISTS ai_usage")
