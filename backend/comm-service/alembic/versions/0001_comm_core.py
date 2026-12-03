"""Communication tables + RLS.

Self-contained tenant_rls_policy (no boot-order dependency). One statement per
execute() (asyncpg). User references are plain UUIDs (no cross-service FK). FKs
within the service (message -> conversation) are enforced.

Revision ID: 0001_comm_core
Revises:
Create Date: 2026-07-03
"""
from alembic import op

revision = "0001_comm_core"
down_revision = None
branch_labels = None
depends_on = None

RLS_HELPER = """
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""

TABLES = ["announcements", "conversations", "messages", "notifications"]

DDL = [
    """
    CREATE TABLE announcements (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        author_id uuid NOT NULL,
        title varchar(200) NOT NULL,
        body text NOT NULL,
        audience_type varchar(12) NOT NULL DEFAULT 'school',
        audience_value varchar(32),
        is_pinned boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE conversations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        participant_a uuid NOT NULL,
        participant_b uuid NOT NULL,
        last_message_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_conversation_pair UNIQUE (participant_a, participant_b)
    )
    """,
    """
    CREATE TABLE messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender_id uuid NOT NULL,
        body text NOT NULL,
        read_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid NOT NULL,
        kind varchar(24) NOT NULL DEFAULT 'info',
        title varchar(200) NOT NULL,
        body text,
        reference_id uuid,
        read_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_announcements_school ON announcements(school_id)",
    "CREATE INDEX ix_announcements_author ON announcements(author_id)",
    "CREATE INDEX ix_conversations_school ON conversations(school_id)",
    "CREATE INDEX ix_conversations_a ON conversations(participant_a)",
    "CREATE INDEX ix_conversations_b ON conversations(participant_b)",
    "CREATE INDEX ix_messages_school ON messages(school_id)",
    "CREATE INDEX ix_messages_conversation ON messages(conversation_id)",
    "CREATE INDEX ix_notifications_school ON notifications(school_id)",
    "CREATE INDEX ix_notifications_user ON notifications(user_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in DDL:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
