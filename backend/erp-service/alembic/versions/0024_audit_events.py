"""Audit trail — a general 'who changed what' log for sensitive writes.

Revision ID: 0024_audit_events
Revises: 0023_library
Create Date: 2026-08-08
"""
from alembic import op

revision = "0024_audit_events"
down_revision = "0023_library"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS audit_events (
            id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id     uuid NOT NULL,
            actor_user_id uuid,
            action        varchar(48) NOT NULL,
            entity_type   varchar(48),
            entity_id     uuid,
            summary       text,
            created_at    timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_audit_events_school_when ON audit_events (school_id, created_at DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS audit_events")
