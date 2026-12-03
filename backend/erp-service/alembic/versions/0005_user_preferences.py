"""Add user_preferences: per-user preference documents (notifications, privacy,
etc.) used by the Teacher/Student/Parent/Tutor/Staff setup pages.

Scoped to the calling user, not a school — no tenant RLS (see
app.models.UserPreference).

Revision ID: 0005_user_preferences
Revises: 0004_staff_profile
Create Date: 2026-07-16
"""
from alembic import op

revision = "0005_user_preferences"
down_revision = "0004_staff_profile"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS user_preferences (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL,
            key varchar(64) NOT NULL,
            value jsonb NOT NULL DEFAULT '{}'::jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_user_pref_key UNIQUE (user_id, key)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_user_preferences_user_id ON user_preferences (user_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS user_preferences")
