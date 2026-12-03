"""Payments tables + RLS.

Self-contained tenant_rls_policy (no boot-order dependency). One statement per
execute() (asyncpg). External references are plain UUIDs (no cross-service FK);
the invoice -> payment FK is enforced.

Revision ID: 0001_payment_core
Revises:
Create Date: 2026-07-03
"""
from alembic import op

revision = "0001_payment_core"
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

TABLES = ["fee_items", "invoices", "payments"]

DDL = [
    """
    CREATE TABLE fee_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(200) NOT NULL,
        description text,
        amount numeric(10,2) NOT NULL,
        due_date date,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE invoices (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        recipient_user_id uuid NOT NULL,
        student_id uuid,
        student_name varchar(200),
        fee_item_id uuid,
        title varchar(200) NOT NULL,
        amount numeric(10,2) NOT NULL,
        amount_paid numeric(10,2) NOT NULL DEFAULT 0,
        due_date date,
        status varchar(12) NOT NULL DEFAULT 'pending',
        issued_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        amount numeric(10,2) NOT NULL,
        method varchar(12) NOT NULL DEFAULT 'online',
        reference varchar(120),
        status varchar(12) NOT NULL DEFAULT 'success',
        paid_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_fee_items_school ON fee_items(school_id)",
    "CREATE INDEX ix_invoices_school ON invoices(school_id)",
    "CREATE INDEX ix_invoices_recipient ON invoices(recipient_user_id)",
    "CREATE INDEX ix_invoices_status ON invoices(status)",
    "CREATE INDEX ix_payments_school ON payments(school_id)",
    "CREATE INDEX ix_payments_invoice ON payments(invoice_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in DDL:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
