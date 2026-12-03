"""College student grievances (UGC Redress of Grievances of Students Regulations, 2023).

  college_grievances          a student's grievance: reference number, category, what
                              it is about, its status (submitted, under review,
                              resolved, rejected, appealed, closed), who on the
                              committee has it, the day a response is due, and the
                              outcome or the appeal
  college_grievance_updates   the conversation and every change of status, in order

The committee (Student Grievance Redressal Committee) and the days allowed to respond
are the school_settings key "college_grievance".

Revision ID: 0075_college_grievances
Revises: 0074_college_placement
Create Date: 2026-10-14
"""
from alembic import op

revision = "0075_college_grievances"
down_revision = "0074_college_placement"
branch_labels = None
depends_on = None

TABLES = ("college_grievances", "college_grievance_updates")


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_grievances (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        ref_no varchar(24) NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        category varchar(24) NOT NULL,
        subject varchar(200) NOT NULL,
        description text NOT NULL,
        status varchar(14) NOT NULL DEFAULT 'submitted',
        assigned_staff_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        due_on date NOT NULL,
        resolution text,
        resolved_at timestamptz,
        appeal_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_grievance_ref UNIQUE (school_id, ref_no),
        CONSTRAINT ck_college_grievance_status CHECK (status IN ('submitted','under_review','resolved','rejected','appealed','closed'))
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_grievance_updates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        grievance_id uuid NOT NULL REFERENCES college_grievances(id) ON DELETE CASCADE,
        author_user_id uuid,
        author_name varchar(160),
        by_role varchar(10) NOT NULL,
        message text,
        status varchar(14),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_grievance_by CHECK (by_role IN ('student','committee'))
    )
    """)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_grievances_student ON college_grievances (school_id, student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_grievance_updates ON college_grievance_updates (grievance_id, created_at)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
