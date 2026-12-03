"""College supplementary exams.

  college_supplementary_exams   a re-exam sitting for one course in a supplementary
                                session ("Supplementary exams, December 2026"): date,
                                time and venue. Scheduling it registers every student
                                with that course outstanding for their next attempt.

The ATKT rule (how many backlogs a student may carry into the next year) is the
school_settings key "college_progression"; detention uses the existing
college_students.status 'detained'.

Revision ID: 0072_college_supplementary
Revises: 0071_college_teaching
Create Date: 2026-10-14
"""
from alembic import op

revision = "0072_college_supplementary"
down_revision = "0071_college_teaching"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_supplementary_exams (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        session varchar(120) NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        exam_date date NOT NULL,
        start_time time,
        end_time time,
        venue varchar(120),
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_supplementary UNIQUE (school_id, session, course_id)
    )
    """)
    op.execute("SELECT tenant_rls_policy('college_supplementary_exams')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_supplementary_date ON college_supplementary_exams (school_id, exam_date)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS college_supplementary_exams CASCADE")
