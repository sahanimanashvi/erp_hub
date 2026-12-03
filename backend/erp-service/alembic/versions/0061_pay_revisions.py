"""Pay scales and salary revisions (increments, promotions, revisions) with arrears.

  pay_scales        a scale an employee is paid on: starting basic, the yearly
                    increment (an amount or a percentage), the maximum, and the
                    month the increment falls due
  salary_revisions  every change to an employee's pay: from what to what, from
                    when, why (increment, promotion, revision), under which order;
                    and, when it reaches back into months already paid, the
                    arrears for each of those months and the month they were paid in

The employee's current pay stays where the payroll run reads it
(``staff.profile.payroll.components``); a revision records the change and applies it.

Revision ID: 0061_pay_revisions
Revises: 0060_payslip_lines
Create Date: 2026-10-13
"""
from alembic import op

revision = "0061_pay_revisions"
down_revision = "0060_payslip_lines"
branch_labels = None
depends_on = None

TABLES = ("pay_scales", "salary_revisions")


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS pay_scales (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            name varchar(120) NOT NULL,
            basic_min numeric(12,2) NOT NULL,
            basic_max numeric(12,2),
            increment_type varchar(8) NOT NULL DEFAULT 'amount',
            increment_value numeric(12,2) NOT NULL DEFAULT 0,
            increment_month smallint NOT NULL DEFAULT 4,
            notes text,
            active boolean NOT NULL DEFAULT true,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_pay_scale_name UNIQUE (school_id, name),
            CONSTRAINT ck_pay_scale_increment CHECK (increment_type IN ('amount','percent') AND increment_value >= 0),
            CONSTRAINT ck_pay_scale_month CHECK (increment_month BETWEEN 1 AND 12),
            CONSTRAINT ck_pay_scale_range CHECK (basic_min >= 0 AND (basic_max IS NULL OR basic_max >= basic_min))
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS salary_revisions (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            kind varchar(16) NOT NULL DEFAULT 'revision',
            effective_from date NOT NULL,
            old_components jsonb NOT NULL DEFAULT '{}'::jsonb,
            new_components jsonb NOT NULL DEFAULT '{}'::jsonb,
            pay_scale_id uuid REFERENCES pay_scales(id) ON DELETE SET NULL,
            reason text,
            order_no varchar(60),
            arrears jsonb NOT NULL DEFAULT '[]'::jsonb,
            arrears_total numeric(12,2) NOT NULL DEFAULT 0,
            arrears_pf_wage numeric(12,2) NOT NULL DEFAULT 0,
            arrears_paid_in varchar(7),
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT ck_salary_revision_kind CHECK (kind IN ('increment','promotion','revision','scale'))
        )
        """
    )
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_salary_revision_staff ON salary_revisions (staff_id, effective_from DESC)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
