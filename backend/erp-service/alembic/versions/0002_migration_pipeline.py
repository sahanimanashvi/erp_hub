"""Bulk Migration & Provisioning pipeline (Module 19).

Adds migration provenance to students, plus the batch/staging/id-card tables.
Self-contained tenant_rls_policy; one statement per execute() (asyncpg).

Revision ID: 0002_migration_pipeline
Revises: 0001_erp_core
Create Date: 2026-07-03
"""
from alembic import op

revision = "0002_migration_pipeline"
down_revision = "0001_erp_core"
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

STUDENT_COLS = [
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS legacy_id varchar(64)",
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS source_system varchar(64)",
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS migration_batch_id uuid",
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS orig_admission_date date",
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS attendance_from date",
    "CREATE INDEX IF NOT EXISTS ix_students_legacy ON students(legacy_id)",
    "CREATE INDEX IF NOT EXISTS ix_students_migration_batch ON students(migration_batch_id)",
]

TABLES = ["migration_batches", "migration_rows", "id_cards"]

DDL = [
    """
    CREATE TABLE migration_batches (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        source_system varchar(64) NOT NULL,
        file_name varchar(255),
        uploaded_by uuid,
        total_rows integer NOT NULL DEFAULT 0,
        success_count integer NOT NULL DEFAULT 0,
        error_count integer NOT NULL DEFAULT 0,
        status varchar(16) NOT NULL DEFAULT 'uploaded',
        started_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE migration_rows (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        batch_id uuid NOT NULL REFERENCES migration_batches(id) ON DELETE CASCADE,
        row_index integer NOT NULL,
        raw jsonb NOT NULL,
        validation_errors jsonb,
        dedup_status varchar(12) NOT NULL DEFAULT 'new',
        matched_student_id uuid,
        status varchar(12) NOT NULL DEFAULT 'uploaded',
        student_id uuid,
        provisioning jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE id_cards (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        qr_code varchar(128) NOT NULL,
        rfid_tag varchar(64),
        photo_url varchar(1024),
        issued_date date DEFAULT current_date,
        valid_till date,
        status varchar(16) NOT NULL DEFAULT 'issued',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_migration_batches_school ON migration_batches(school_id)",
    "CREATE INDEX ix_migration_batches_status ON migration_batches(status)",
    "CREATE INDEX ix_migration_rows_school ON migration_rows(school_id)",
    "CREATE INDEX ix_migration_rows_batch ON migration_rows(batch_id)",
    "CREATE INDEX ix_migration_rows_status ON migration_rows(status)",
    "CREATE INDEX ix_id_cards_school ON id_cards(school_id)",
    "CREATE INDEX ix_id_cards_student ON id_cards(student_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in STUDENT_COLS:
        op.execute(stmt)
    for stmt in DDL:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
    for col in ("legacy_id", "source_system", "migration_batch_id", "orig_admission_date", "attendance_from"):
        op.execute(f"ALTER TABLE students DROP COLUMN IF EXISTS {col}")
