"""Attendance by period and subject, beside the daily register.

  period_attendance   one student in one period on one day: present, absent or late,
                      with the subject and teacher of that period (copied from the
                      timetable when it is marked, so a later timetable change does
                      not rewrite what was taught)

The daily register (attendance) is unchanged; this sits next to it, so a school can
see that a student came to school but missed Physics.

Revision ID: 0065_period_attendance
Revises: 0064_student_docs
Create Date: 2026-10-13
"""
from alembic import op

revision = "0065_period_attendance"
down_revision = "0064_student_docs"
branch_labels = None
depends_on = None

DDL = """
CREATE TABLE IF NOT EXISTS period_attendance (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL,
    section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    date date NOT NULL,
    period_no integer NOT NULL,
    subject_id uuid REFERENCES subjects(id) ON DELETE SET NULL,
    subject_name varchar(120),
    teacher_id uuid REFERENCES staff(id) ON DELETE SET NULL,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status varchar(8) NOT NULL,
    marked_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_period_attendance UNIQUE (student_id, date, period_no),
    CONSTRAINT ck_period_attendance_status CHECK (status IN ('present','absent','late'))
)
"""


def upgrade() -> None:
    op.execute(DDL)
    op.execute("SELECT tenant_rls_policy('period_attendance')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_period_attendance_section ON period_attendance (school_id, section_id, date, period_no)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_period_attendance_student ON period_attendance (school_id, student_id, date)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS period_attendance CASCADE")
