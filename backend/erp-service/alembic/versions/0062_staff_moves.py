"""Staff transfers, and the way out: resignation (or retirement, termination, end of
contract) through acceptance, clearance and full and final settlement.

  staff_transfers  a move between departments, designations or campuses, from a
                   date, under an order: what it was and what it became
  staff_exits      one leaving: why, when it was submitted, the notice and the last
                   working day, whether it was accepted (or withdrawn), the
                   clearance checklist, the full and final settlement, and when it
                   was completed (which marks the employee inactive)

Revision ID: 0062_staff_moves
Revises: 0061_pay_revisions
Create Date: 2026-10-13
"""
from alembic import op

revision = "0062_staff_moves"
down_revision = "0061_pay_revisions"
branch_labels = None
depends_on = None

TABLES = ("staff_transfers", "staff_exits")


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS staff_transfers (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            effective_from date NOT NULL,
            from_department varchar(120), to_department varchar(120),
            from_designation varchar(64), to_designation varchar(64),
            from_campus varchar(120), to_campus varchar(120),
            order_no varchar(60),
            reason text,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS staff_exits (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            kind varchar(16) NOT NULL DEFAULT 'resignation',
            submitted_on date NOT NULL,
            reason text,
            notice_days integer NOT NULL DEFAULT 30,
            last_working_day date NOT NULL,
            status varchar(12) NOT NULL DEFAULT 'submitted',
            decided_by uuid,
            decided_on date,
            clearance jsonb NOT NULL DEFAULT '[]'::jsonb,
            settlement jsonb NOT NULL DEFAULT '{}'::jsonb,
            completed_on date,
            notes text,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT ck_staff_exit_kind CHECK (kind IN ('resignation','retirement','termination','contract_end','death','other')),
            CONSTRAINT ck_staff_exit_status CHECK (status IN ('submitted','accepted','withdrawn','completed')),
            CONSTRAINT ck_staff_exit_notice CHECK (notice_days >= 0)
        )
        """
    )
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_staff_transfer_staff ON staff_transfers (staff_id, effective_from DESC)")
    # One leaving in progress per employee.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_exit_open ON staff_exits (staff_id) WHERE status IN ('submitted','accepted')")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
