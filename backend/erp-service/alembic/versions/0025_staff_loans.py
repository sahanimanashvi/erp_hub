"""Staff loans — request, approve, track repayment.

Revision ID: 0025_staff_loans
Revises: 0024_audit_events
Create Date: 2026-08-09
"""
from alembic import op

revision = "0025_staff_loans"
down_revision = "0024_audit_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS staff_loans (
            id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id     uuid NOT NULL,
            staff_id      uuid NOT NULL,
            amount        integer NOT NULL,
            reason        varchar(256),
            installments  integer NOT NULL DEFAULT 1,
            monthly_emi   integer NOT NULL DEFAULT 0,
            status        varchar(16) NOT NULL DEFAULT 'pending',
            requested_at  date NOT NULL DEFAULT current_date,
            approved_at   date,
            approved_by   uuid,
            notes         text,
            created_at    timestamptz NOT NULL DEFAULT now(),
            updated_at    timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_staff_loans_staff ON staff_loans (staff_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_staff_loans_school_status ON staff_loans (school_id, status)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS staff_loans")
