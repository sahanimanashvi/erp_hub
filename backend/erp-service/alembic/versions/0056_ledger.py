"""Double-entry ledger: chart of accounts, journal entries and their lines.

  ledger_accounts   the school's chart of accounts: assets, liabilities, equity,
                    income and expense, each with an opening balance
  journal_entries   one voucher (receipt, payment, journal, contra), numbered per
                    school, dated, with a narration
  journal_lines     its debit and credit lines; an entry's debits equal its credits

Fee payments, fee refunds, paid payslips and the Finance screens' income, expense
and transfer records are posted here automatically. Such an entry names its
source (``source_type`` + ``source_id``) and a fingerprint of it (``source_hash``),
so the sync that posts them can tell a new source from one already posted, and an
edited or deleted source from an unchanged one. Those entries are derived and are
corrected at their source; vouchers entered here are corrected by reversing them.

Bank reconciliation marks a line of a bank account cleared on the date the bank
shows it (``cleared_on``), with the statement's reference.

Revision ID: 0056_ledger
Revises: 0055_route_gps_device
Create Date: 2026-10-13
"""
from alembic import op

revision = "0056_ledger"
down_revision = "0055_route_gps_device"
branch_labels = None
depends_on = None

TABLES = ("ledger_accounts", "journal_entries", "journal_lines")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS ledger_accounts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        code varchar(20) NOT NULL,
        name varchar(120) NOT NULL,
        acc_type varchar(12) NOT NULL,
        group_name varchar(60) NOT NULL DEFAULT '',
        -- Cash in hand and bank accounts: the ones a receipt, payment or contra
        -- moves money through, and the ones the day book and reconciliation show.
        is_cash_bank boolean NOT NULL DEFAULT false,
        opening_debit numeric(14,2) NOT NULL DEFAULT 0,
        opening_credit numeric(14,2) NOT NULL DEFAULT 0,
        opening_date date,
        -- An account the automatic postings rely on (cash, bank, fee income,
        -- salaries): renamable, never disabled.
        system_key varchar(40),
        -- An account made from a Finance screen record (an account, or an income
        -- or expense head): that record's key, so a second sync finds it again.
        source_key varchar(120),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_ledger_account_code UNIQUE (school_id, code),
        CONSTRAINT ck_ledger_account_type CHECK (acc_type IN ('asset','liability','equity','income','expense')),
        CONSTRAINT ck_ledger_account_opening CHECK (opening_debit >= 0 AND opening_credit >= 0)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS journal_entries (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        entry_no integer NOT NULL,
        entry_date date NOT NULL,
        voucher_type varchar(12) NOT NULL,
        narration text NOT NULL DEFAULT '',
        reference varchar(80),
        source_type varchar(24),
        source_id varchar(80),
        source_hash varchar(64),
        -- A reversal names the entry it undoes; that entry is then reversed.
        reverses_id uuid REFERENCES journal_entries(id) ON DELETE SET NULL,
        reversed boolean NOT NULL DEFAULT false,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_journal_entry_no UNIQUE (school_id, entry_no),
        CONSTRAINT ck_journal_voucher CHECK (voucher_type IN ('receipt','payment','journal','contra'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS journal_lines (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        entry_id uuid NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
        debit numeric(14,2) NOT NULL DEFAULT 0,
        credit numeric(14,2) NOT NULL DEFAULT 0,
        memo text,
        cleared_on date,
        bank_ref varchar(80),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_journal_line_amount CHECK (
            debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0)
        )
    )
    """,
]

INDEXES = [
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_account_system "
    "ON ledger_accounts (school_id, system_key) WHERE system_key IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_account_source "
    "ON ledger_accounts (school_id, source_key) WHERE source_key IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_entry_source "
    "ON journal_entries (school_id, source_type, source_id) WHERE source_type IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS ix_journal_entry_date ON journal_entries (school_id, entry_date)",
    "CREATE INDEX IF NOT EXISTS ix_journal_line_entry ON journal_lines (entry_id)",
    "CREATE INDEX IF NOT EXISTS ix_journal_line_account ON journal_lines (school_id, account_id)",
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for table in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{table}')")
    for stmt in INDEXES:
        op.execute(stmt)


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
