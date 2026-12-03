"""Reports engine tables — report_templates / report_jobs / scheduled_reports /
report_audit_logs. analytics-service's first owned tables (shared Postgres,
per-service alembic history). All four are RLS-scoped: a row is visible when its
``school_id`` matches the request's school, or its owning-user column matches the
caller, or RLS is bypassed (platform Super Admin). Policies are written inline
(not via the shared ``tenant_rls_policy`` helper) so there is no boot-ordering
dependency on another service's migrations. One statement per execute (asyncpg).

Revision ID: 0001_reports
Revises:
Create Date: 2026-07-16
"""
from alembic import op

revision = "0001_reports"
down_revision = None
branch_labels = None
depends_on = None

# (table, owning-user column) — the user column that grants a caller access to
# their own rows in addition to the school match.
_TABLES = [
    ("report_templates", "owner_user_id"),
    ("report_jobs", "requested_by"),
    ("scheduled_reports", "created_by"),
    ("report_audit_logs", "actor_user_id"),
]

DDL = [
    """
    CREATE TABLE report_templates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(160) NOT NULL,
        report_key varchar(80) NOT NULL,
        owner_user_id uuid NOT NULL,
        school_id uuid,
        platform_scope boolean NOT NULL DEFAULT false,
        filters_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        columns_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        visibility varchar(16) NOT NULL DEFAULT 'private',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_report_templates_report_key ON report_templates (report_key)",
    "CREATE INDEX ix_report_templates_owner ON report_templates (owner_user_id)",
    "CREATE INDEX ix_report_templates_school ON report_templates (school_id)",
    """
    CREATE TABLE report_jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        report_key varchar(80) NOT NULL,
        requested_by uuid NOT NULL,
        school_id uuid,
        platform_scope boolean NOT NULL DEFAULT false,
        status varchar(16) NOT NULL DEFAULT 'ready',
        filters_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        export_format varchar(12) NOT NULL DEFAULT 'csv',
        file_name varchar(200),
        file_content text,
        error_message varchar(400),
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_report_jobs_report_key ON report_jobs (report_key)",
    "CREATE INDEX ix_report_jobs_requested_by ON report_jobs (requested_by)",
    "CREATE INDEX ix_report_jobs_school ON report_jobs (school_id)",
    """
    CREATE TABLE scheduled_reports (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        report_key varchar(80) NOT NULL,
        name varchar(160) NOT NULL,
        created_by uuid NOT NULL,
        school_id uuid,
        platform_scope boolean NOT NULL DEFAULT false,
        filters_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        frequency varchar(12) NOT NULL DEFAULT 'weekly',
        recipients_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        export_format varchar(12) NOT NULL DEFAULT 'pdf',
        next_run_at timestamptz,
        status varchar(12) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_scheduled_reports_report_key ON scheduled_reports (report_key)",
    "CREATE INDEX ix_scheduled_reports_created_by ON scheduled_reports (created_by)",
    "CREATE INDEX ix_scheduled_reports_school ON scheduled_reports (school_id)",
    """
    CREATE TABLE report_audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_user_id uuid,
        actor_role varchar(32),
        action varchar(48) NOT NULL,
        report_key varchar(80),
        school_id uuid,
        platform_scope boolean NOT NULL DEFAULT false,
        metadata jsonb,
        ip_address varchar(64),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_report_audit_logs_actor ON report_audit_logs (actor_user_id)",
    "CREATE INDEX ix_report_audit_logs_school ON report_audit_logs (school_id)",
]

DROP = [
    "DROP TABLE IF EXISTS report_audit_logs CASCADE",
    "DROP TABLE IF EXISTS scheduled_reports CASCADE",
    "DROP TABLE IF EXISTS report_jobs CASCADE",
    "DROP TABLE IF EXISTS report_templates CASCADE",
]


def _rls(table: str, user_col: str) -> list[str]:
    predicate = (
        f"school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid "
        f"OR {user_col} = NULLIF(current_setting('app.current_user_id', true), '')::uuid "
        f"OR current_setting('app.bypass_rls', true) = 'on'"
    )
    return [
        f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY",
        f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {table} USING ({predicate}) WITH CHECK ({predicate})",
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO skolar_app",
    ]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for table, user_col in _TABLES:
        for stmt in _rls(table, user_col):
            op.execute(stmt)


def downgrade() -> None:
    for stmt in DROP:
        op.execute(stmt)
