"""Subscriptions on schools + platform activity log (Module 20).

Additive: adds schools.plan and a non-tenant-scoped activity_logs table.
One statement per execute() (asyncpg).

Revision ID: 0004_subscriptions_activity
Revises: 0003_rls_nullif
Create Date: 2026-07-03
"""
from alembic import op

revision = "0004_subscriptions_activity"
down_revision = "0003_rls_nullif"
branch_labels = None
depends_on = None

STMTS = [
    "ALTER TABLE schools ADD COLUMN IF NOT EXISTS plan varchar(16) NOT NULL DEFAULT 'basic'",
    """
    CREATE TABLE IF NOT EXISTS activity_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_user_id uuid,
        actor_email varchar(320),
        action varchar(64) NOT NULL,
        target_type varchar(32),
        target_id varchar(64),
        detail jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_activity_logs_actor ON activity_logs(actor_user_id)",
    "CREATE INDEX IF NOT EXISTS ix_activity_logs_created ON activity_logs(created_at)",
]


def upgrade() -> None:
    for s in STMTS:
        op.execute(s)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS activity_logs CASCADE")
    op.execute("ALTER TABLE schools DROP COLUMN IF EXISTS plan")
