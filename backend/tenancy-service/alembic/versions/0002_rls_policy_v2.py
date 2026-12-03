"""Upgrade tenant_rls_policy: allow own-user rows + superadmin bypass.

The v1 policy only matched app.current_school_id, which (a) blocked a user from
listing their own memberships across schools, and (b) blocked superadmin
cross-school operations. v2 grants read when the row is in the active school OR
is the caller's own row OR bypass is on; writes require the active school OR bypass.

Revision ID: 0002_rls_policy_v2
Revises: 0001_rls_foundation
Create Date: 2026-07-01
"""
from alembic import op

revision = "0002_rls_policy_v2"
down_revision = "0001_rls_foundation"
branch_labels = None
depends_on = None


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

POLICY_V1 = """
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
    op.execute(POLICY_V2)
    # Re-apply so the memberships policy is recreated with the v2 definition.
    op.execute("SELECT tenant_rls_policy('memberships')")


def downgrade() -> None:
    op.execute(POLICY_V1)
    op.execute("SELECT tenant_rls_policy('memberships')")
