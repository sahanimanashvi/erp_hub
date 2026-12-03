"""HR — leave requests, payroll runs, payslips.

Revision ID: 0008_hr_leave_payroll
Revises: 0007_attendance
Create Date: 2026-07-18
"""
from alembic import op

revision = "0008_hr_leave_payroll"
down_revision = "0007_attendance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ---- Leave ----
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS leave_requests (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            leave_type varchar(16) NOT NULL DEFAULT 'casual',
            from_date date NOT NULL,
            to_date date NOT NULL,
            days integer NOT NULL DEFAULT 1,
            reason varchar(512),
            status varchar(16) NOT NULL DEFAULT 'pending',
            decided_by uuid,
            decided_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_leave_school ON leave_requests (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_leave_staff ON leave_requests (staff_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_leave_status ON leave_requests (status)")
    op.execute("SELECT tenant_rls_policy('leave_requests')")

    # ---- Payroll runs ----
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS payroll_runs (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            month varchar(7) NOT NULL,
            status varchar(16) NOT NULL DEFAULT 'completed',
            run_by uuid,
            staff_count integer NOT NULL DEFAULT 0,
            total_net numeric(14,2) NOT NULL DEFAULT 0,
            notes varchar(255),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_payroll_run_school ON payroll_runs (school_id)")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_run_month "
        "ON payroll_runs (school_id, month)"
    )
    op.execute("SELECT tenant_rls_policy('payroll_runs')")

    # ---- Payslips ----
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS payslips (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
            staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            month varchar(7) NOT NULL,
            basic numeric(12,2) NOT NULL DEFAULT 0,
            allowances numeric(12,2) NOT NULL DEFAULT 0,
            deductions numeric(12,2) NOT NULL DEFAULT 0,
            net numeric(12,2) NOT NULL DEFAULT 0,
            status varchar(16) NOT NULL DEFAULT 'pending',
            paid_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_payslip_school ON payslips (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_payslip_run ON payslips (run_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_payslip_staff ON payslips (staff_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_payslip_month ON payslips (month)")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_payslip_staff_month "
        "ON payslips (school_id, staff_id, month)"
    )
    op.execute("SELECT tenant_rls_policy('payslips')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS payslips")
    op.execute("DROP TABLE IF EXISTS payroll_runs")
    op.execute("DROP TABLE IF EXISTS leave_requests")
