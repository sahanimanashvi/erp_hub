"""Budgets and the capital expenditure plan.

  budgets         one budget per financial year (April to March): draft while it is
                  being drawn up, approved once the principal signs it off (then it is
                  fixed until reopened)
  budget_lines    the amount planned for one ledger account (an income or expense
                  head) in each of the year's twelve months
  capex_items     a capital purchase or project the school plans: a building, lab,
                  buses, computers. Proposed with an estimate and a month, approved or
                  rejected, ordered, and completed at its actual cost

Actual figures are never stored here: they are read from the ledger, so the budget
report is always up to date with the books.

Revision ID: 0067_budget_capex
Revises: 0066_transport_driver
Create Date: 2026-10-13
"""
from alembic import op

revision = "0067_budget_capex"
down_revision = "0066_transport_driver"
branch_labels = None
depends_on = None

TABLES = ("budgets", "budget_lines", "capex_items")
DDL = [
    """
    CREATE TABLE IF NOT EXISTS budgets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        fy_start date NOT NULL,
        status varchar(10) NOT NULL DEFAULT 'draft',
        notes text,
        approved_by uuid,
        approved_at timestamptz,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_budget_year UNIQUE (school_id, fy_start),
        CONSTRAINT ck_budget_status CHECK (status IN ('draft','approved'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS budget_lines (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE CASCADE,
        months numeric(14,2)[] NOT NULL DEFAULT ARRAY[0,0,0,0,0,0,0,0,0,0,0,0]::numeric(14,2)[],
        note text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_budget_line UNIQUE (budget_id, account_id),
        CONSTRAINT ck_budget_line_months CHECK (array_length(months, 1) = 12)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS capex_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        fy_start date NOT NULL,
        title varchar(200) NOT NULL,
        category varchar(30) NOT NULL DEFAULT 'other',
        department varchar(80),
        priority varchar(8) NOT NULL DEFAULT 'medium',
        est_cost numeric(14,2) NOT NULL,
        planned_month date,
        funding varchar(20) NOT NULL DEFAULT 'own_funds',
        justification text,
        vendor varchar(160),
        status varchar(10) NOT NULL DEFAULT 'proposed',
        decision_note text,
        decided_by uuid,
        decided_at timestamptz,
        actual_cost numeric(14,2),
        completed_on date,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_capex_status CHECK (status IN ('proposed','approved','rejected','ordered','completed','deferred')),
        CONSTRAINT ck_capex_priority CHECK (priority IN ('high','medium','low')),
        CONSTRAINT ck_capex_cost CHECK (est_cost >= 0 AND (actual_cost IS NULL OR actual_cost >= 0))
    )
    """,
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_capex_year ON capex_items (school_id, fy_start, status)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
