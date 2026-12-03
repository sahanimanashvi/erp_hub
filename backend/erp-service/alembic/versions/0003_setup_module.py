"""Setup module (Configuration): settings store, houses, audit log.

Self-contained tenant_rls_policy; one statement per execute() (asyncpg).

Revision ID: 0003_setup_module
Revises: 0002_migration_pipeline
Create Date: 2026-07-13
"""
from alembic import op

revision = "0003_setup_module"
down_revision = "0002_migration_pipeline"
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

TABLES = ["school_settings", "houses", "setup_audit_log"]

DDL = [
    """
    CREATE TABLE school_settings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        key varchar(64) NOT NULL,
        value jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_school_setting_key UNIQUE (school_id, key)
    )
    """,
    """
    CREATE TABLE houses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(64) NOT NULL,
        color varchar(16) NOT NULL DEFAULT 'blue',
        master varchar(128),
        members integer NOT NULL DEFAULT 0,
        points integer NOT NULL DEFAULT 0,
        senior integer NOT NULL DEFAULT 0,
        middle integer NOT NULL DEFAULT 0,
        junior integer NOT NULL DEFAULT 0,
        male integer NOT NULL DEFAULT 0,
        female integer NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_house_school_name UNIQUE (school_id, name)
    )
    """,
    """
    CREATE TABLE setup_audit_log (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        actor_id uuid,
        resource varchar(64) NOT NULL,
        action varchar(32) NOT NULL,
        summary varchar(255),
        detail jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_school_settings_school ON school_settings(school_id)",
    "CREATE INDEX ix_houses_school ON houses(school_id)",
    "CREATE INDEX ix_setup_audit_school ON setup_audit_log(school_id)",
    "CREATE INDEX ix_setup_audit_actor ON setup_audit_log(actor_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in DDL:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {tbl} TO skolar_app")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
