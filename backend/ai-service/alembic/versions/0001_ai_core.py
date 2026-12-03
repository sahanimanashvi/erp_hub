"""AI Engine core tables + RLS + full-text retrieval index.

Self-contained tenant_rls_policy (no boot-order dependency). One statement per
execute() (asyncpg). References to ERP/LMS rows are plain UUIDs (no cross-service
FK). ai_document_chunks carries a GENERATED tsvector column with a GIN index for
grounded full-text retrieval by the tutor.

Revision ID: 0001_ai_core
Revises:
Create Date: 2026-07-03
"""
from alembic import op

revision = "0001_ai_core"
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

TABLES = ["ai_documents", "ai_document_chunks", "ai_conversations", "ai_messages", "ai_reports"]

DDL = [
    """
    CREATE TABLE ai_documents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        title varchar(300) NOT NULL,
        source_type varchar(16) NOT NULL DEFAULT 'text',
        course_id uuid,
        chunk_count integer NOT NULL DEFAULT 0,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE ai_document_chunks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        document_id uuid NOT NULL REFERENCES ai_documents(id) ON DELETE CASCADE,
        ordinal integer NOT NULL DEFAULT 0,
        content text NOT NULL,
        search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE ai_conversations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid NOT NULL,
        title varchar(200) NOT NULL,
        course_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE ai_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        role varchar(16) NOT NULL,
        content text NOT NULL,
        sources jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE ai_reports (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid,
        student_name varchar(200) NOT NULL,
        kind varchar(24) NOT NULL DEFAULT 'performance',
        title varchar(200) NOT NULL,
        content text NOT NULL,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_ai_documents_school ON ai_documents(school_id)",
    "CREATE INDEX ix_ai_documents_course ON ai_documents(course_id)",
    "CREATE INDEX ix_ai_chunks_school ON ai_document_chunks(school_id)",
    "CREATE INDEX ix_ai_chunks_document ON ai_document_chunks(document_id)",
    "CREATE INDEX ix_ai_chunks_search ON ai_document_chunks USING GIN (search_vector)",
    "CREATE INDEX ix_ai_conversations_school ON ai_conversations(school_id)",
    "CREATE INDEX ix_ai_conversations_user ON ai_conversations(user_id)",
    "CREATE INDEX ix_ai_messages_school ON ai_messages(school_id)",
    "CREATE INDEX ix_ai_messages_conversation ON ai_messages(conversation_id)",
    "CREATE INDEX ix_ai_reports_school ON ai_reports(school_id)",
    "CREATE INDEX ix_ai_reports_student ON ai_reports(student_id)",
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
