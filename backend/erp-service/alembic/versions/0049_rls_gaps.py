"""Row-level security on the tenant tables that never got it.

Nine tables carry school_id and were left out of the RLS pass: a query with no
explicit school filter returned every school's rows. The QA runbook found it
from the outside — a brand-new school's principal read Green Valley's subject
mappings, and /records/promotion-history in a school with no students returned
another school's children by name and admission number.

The endpoints are being given explicit filters too, but the policy is the part
that holds when the next query forgets. `tenant_rls_policy` is the same helper
0001/0002 defined, re-created here so this migration stands alone.

The control-plane tables (cp_*) are deliberately left out: they are the
platform's own, not a school's, and their school_id points AT a school rather
than scoping the row to one.

Revision ID: 0049_rls_gaps
Revises: 0048_class_session_scope
Create Date: 2026-09-28
"""
from alembic import op

revision = "0049_rls_gaps"
down_revision = "0048_class_session_scope"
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

TABLES = [
    "module_records",
    "class_year_details",
    "device_tokens",
    "library_books",
    "library_loans",
    "ptm_meetings",
    "staff_loans",
    "transport_assignments",
    "transport_routes",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for table in TABLES:
        # to_regclass, not a bare cast: a table this service has not created on
        # a given deployment must skip rather than fail the whole upgrade.
        op.execute(
            f"DO $$ BEGIN IF to_regclass('{table}') IS NOT NULL "
            f"THEN PERFORM tenant_rls_policy('{table}'); END IF; END $$;"
        )


def downgrade() -> None:
    for table in TABLES:
        op.execute(
            f"DO $$ BEGIN IF to_regclass('{table}') IS NOT NULL THEN "
            f"EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON {table}'; "
            f"EXECUTE 'ALTER TABLE {table} DISABLE ROW LEVEL SECURITY'; "
            f"END IF; END $$;"
        )
