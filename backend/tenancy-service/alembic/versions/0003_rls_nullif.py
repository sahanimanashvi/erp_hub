"""Harden tenant_rls_policy against empty-string GUCs.

Postgres placeholder GUCs (app.*) that have been touched by set_config(..., true)
revert to '' (empty string), not NULL, once the transaction ends. Casting
''::uuid raises. We wrap every current_setting() read in NULLIF(x, '') so an
unset/empty context becomes NULL (which safely fails the row match).

Revision ID: 0003_rls_nullif
Revises: 0002_rls_policy_v2
Create Date: 2026-07-01
"""
from alembic import op

revision = "0003_rls_nullif"
down_revision = "0002_rls_policy_v2"
branch_labels = None
depends_on = None


POLICY_V3 = """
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
            OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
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

# v2 (no NULLIF) — kept for downgrade parity.
POLICY_V2 = """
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
            school_id = current_setting('app.current_school_id', true)::uuid
            OR user_id = current_setting('app.current_user_id', true)::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = current_setting('app.current_school_id', true)::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""


def upgrade() -> None:
    op.execute(POLICY_V3)
    op.execute("SELECT tenant_rls_policy('memberships')")


def downgrade() -> None:
    op.execute(POLICY_V2)
    op.execute("SELECT tenant_rls_policy('memberships')")
