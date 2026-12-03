"""ai_tutor_files — a student's own pages and photos for the AI teacher.

A student can bring their own material to the AI teacher: a worksheet PDF, a
photo of a textbook page, last year's paper. It opens on their board and the
teacher explains what they select on it. It is theirs alone: never shared with
the class, never added to the school's knowledge store, readable only by the
student who uploaded it (the route checks the owner; RLS keeps it inside the
school).

The bytes go wherever the platform's storage is configured
(skolar_common.storage) — S3, disk, or inline in ``file_ref`` like course
materials when neither is set.

Revision ID: 0006_tutor_files
Revises: 0005_document_scope
Create Date: 2026-09-24
"""
from alembic import op

revision = "0006_tutor_files"
down_revision = "0005_document_scope"
branch_labels = None
depends_on = None


STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS ai_tutor_files (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id  uuid NOT NULL,
        user_id    uuid NOT NULL,
        title      varchar(200) NOT NULL,
        file_name  varchar(255) NOT NULL,
        file_type  varchar(100) NOT NULL,
        file_size  integer NOT NULL DEFAULT 0,
        file_ref   text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_ai_tutor_files_owner "
    "ON ai_tutor_files (school_id, user_id, created_at DESC)",
    "ALTER TABLE ai_tutor_files ENABLE ROW LEVEL SECURITY",
    "ALTER TABLE ai_tutor_files FORCE ROW LEVEL SECURITY",
    "DROP POLICY IF EXISTS tenant_isolation ON ai_tutor_files",
    """
    CREATE POLICY tenant_isolation ON ai_tutor_files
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
    for stmt in STATEMENTS:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ai_tutor_files")
