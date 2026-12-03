"""RLS foundation + tenancy tables (schools, memberships).

Installs the reusable ``tenant_rls_policy(regclass)`` helper that any future
tenant table can call in one line to get standard school-scoped isolation.

Revision ID: 0001_rls_foundation
Revises:
Create Date: 2026-07-01
"""
from alembic import op

revision = "0001_rls_foundation"
down_revision = None
branch_labels = None
depends_on = None


TENANT_RLS_HELPER = """
-- Applies the standard tenant isolation policy to a table that has a school_id
-- column. Rows are visible/writable only when their school_id matches the
-- session variable app.current_school_id (set per-request via SET LOCAL).
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (school_id = current_setting('app.current_school_id', true)::uuid)
        WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid)
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""


def upgrade() -> None:
    # asyncpg forbids multiple commands per execute() — one statement each.
    op.execute(TENANT_RLS_HELPER)

    op.execute("""
        CREATE TABLE schools (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            name varchar(255) NOT NULL,
            slug varchar(120) NOT NULL UNIQUE,
            status varchar(32) NOT NULL DEFAULT 'active',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)

    op.execute("""
        CREATE TABLE memberships (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL,
            school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
            role varchar(32) NOT NULL,
            status varchar(32) NOT NULL DEFAULT 'active',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_user_school_role UNIQUE (user_id, school_id, role)
        )
    """)
    op.execute("CREATE INDEX ix_memberships_user_id ON memberships(user_id)")
    op.execute("CREATE INDEX ix_memberships_school_id ON memberships(school_id)")

    # memberships is tenant-scoped → apply RLS.
    op.execute("SELECT tenant_rls_policy('memberships')")

    # Grant table privileges to the RLS-bound app role.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON schools TO skolar_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON memberships TO skolar_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS memberships CASCADE")
    op.execute("DROP TABLE IF EXISTS schools CASCADE")
    op.execute("DROP FUNCTION IF EXISTS tenant_rls_policy(regclass)")
