"""student_profiles — the materialised feature store behind Student-360.

The table was originally created by ``store.init_db()`` (SQLAlchemy
``create_all``) during the Phase-2 build, so it exists in some environments with
``school_id`` as varchar and NO row-level security — the only analytics table
without tenant isolation. This migration makes it match the platform convention:

* owns the table for fresh deploys (CREATE TABLE IF NOT EXISTS),
* converts a pre-existing varchar ``school_id`` to uuid,
* enables + FORCEs RLS with the standard ``tenant_isolation`` policy.

Policies are written inline rather than via tenancy-service's
``tenant_rls_policy`` helper, matching 0001_reports — no boot-ordering
dependency on another service's migrations.

NOTE: FORCE ROW LEVEL SECURITY applies the policy to the table owner too, so
every reader must set ``app.current_school_id`` (or ``app.bypass_rls``) on its
transaction. ``app/store.py::_scoped`` does this; the consumer runs bypassed.

Revision ID: 0002_student_profiles_rls
Revises: 0001_reports
Create Date: 2026-07-21
"""
from alembic import op

revision = "0002_student_profiles_rls"
down_revision = "0001_reports"
branch_labels = None
depends_on = None

CREATE = """
CREATE TABLE IF NOT EXISTS student_profiles (
    student_id      varchar PRIMARY KEY,
    school_id       uuid NOT NULL,
    name            varchar,
    attendance      jsonb NOT NULL DEFAULT '{}'::jsonb,
    attendance_pct  double precision,
    scores          jsonb NOT NULL DEFAULT '{}'::jsonb,
    avg_score       double precision,
    fee_outstanding double precision,
    flags           jsonb NOT NULL DEFAULT '[]'::jsonb,
    risk            varchar NOT NULL DEFAULT 'ok',
    event_count     integer NOT NULL DEFAULT 0,
    updated_at      timestamptz
)
"""

# Pre-existing tables from create_all have school_id as varchar. Rows whose value
# is not a uuid cannot be tenant-scoped and would fail the cast, so they are
# dropped — the store is derived state and is rebuilt from the event stream.
CONVERT = """
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'student_profiles'
          AND column_name = 'school_id'
          AND data_type <> 'uuid'
    ) THEN
        DELETE FROM student_profiles
        WHERE school_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
        ALTER TABLE student_profiles
            ALTER COLUMN school_id TYPE uuid USING school_id::uuid;
        ALTER TABLE student_profiles
            ALTER COLUMN school_id SET NOT NULL;
    END IF;
END
$$
"""

STATEMENTS = [
    CREATE,
    CONVERT,
    "CREATE INDEX IF NOT EXISTS ix_student_profiles_school_id ON student_profiles (school_id)",
    # risk is the early-warning filter; pairing it with school_id keeps that
    # query a single indexed scan per tenant.
    "CREATE INDEX IF NOT EXISTS ix_student_profiles_school_risk ON student_profiles (school_id, risk)",
    "ALTER TABLE student_profiles ENABLE ROW LEVEL SECURITY",
    "ALTER TABLE student_profiles FORCE ROW LEVEL SECURITY",
    "DROP POLICY IF EXISTS tenant_isolation ON student_profiles",
    """
    CREATE POLICY tenant_isolation ON student_profiles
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
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON student_profiles")
    op.execute("ALTER TABLE student_profiles NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE student_profiles DISABLE ROW LEVEL SECURITY")
    op.execute("DROP INDEX IF EXISTS ix_student_profiles_school_risk")
    # ix_student_profiles_school_id and the table itself are left in place: the
    # table predates this migration in already-deployed environments.
