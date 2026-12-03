"""Skolar Bot tablets: tablets, enrol codes, school app list + RLS.

Self-contained tenant_rls_policy (no boot-order dependency), one statement per
execute() (asyncpg), as in tutor-service 0001.

Revision ID: 0001_tablet_core
Revises:
Create Date: 2026-11-25
"""

from alembic import op

revision = "0001_tablet_core"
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

TABLES = ["tablets", "tablet_enroll_codes", "tablet_settings"]

DDL = [
    """
    CREATE TABLE tablets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(120) NOT NULL,
        token_hash varchar(64) NOT NULL UNIQUE,
        model varchar(120),
        serial varchar(120),
        android_version varchar(32),
        launcher_version varchar(32),
        apps jsonb NOT NULL DEFAULT '{}'::jsonb,
        battery integer,
        charging boolean,
        push_token varchar(512),
        last_seen_at timestamptz,
        enrolled_by uuid,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_tablets_school_id ON tablets (school_id)",
    """
    CREATE TABLE tablet_enroll_codes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        code_hash varchar(64) NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        max_uses integer NOT NULL,
        uses integer NOT NULL DEFAULT 0,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_tablet_enroll_codes_school_id ON tablet_enroll_codes (school_id)",
    """
    CREATE TABLE tablet_settings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        apps jsonb NOT NULL DEFAULT '[]'::jsonb,
        updated_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_tablet_settings_school UNIQUE (school_id)
    )
    """,
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in DDL:
        op.execute(stmt)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t}")
