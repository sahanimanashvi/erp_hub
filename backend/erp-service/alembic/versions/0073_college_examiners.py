"""College examiners: who sets, examines, evaluates and moderates each course's exam.

  college_examiners   one appointment for a course in an exam session ("End-semester,
                      November 2026"): the role (paper setter, internal or external
                      examiner, evaluator, moderator), the person — a staff member, or
                      someone from outside the college with their institution and
                      contact — their status (invited, accepted, declined, completed)
                      and the fee agreed.

Revision ID: 0073_college_examiners
Revises: 0072_college_supplementary
Create Date: 2026-10-14
"""
from alembic import op

revision = "0073_college_examiners"
down_revision = "0072_college_supplementary"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_examiners (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        session varchar(120) NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        role varchar(20) NOT NULL,
        staff_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        external_name varchar(160),
        institution varchar(200),
        email varchar(160),
        phone varchar(30),
        status varchar(12) NOT NULL DEFAULT 'invited',
        fee numeric(12,2),
        notes varchar(300),
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_examiner_role CHECK (role IN ('paper_setter','internal_examiner','external_examiner','evaluator','moderator')),
        CONSTRAINT ck_college_examiner_status CHECK (status IN ('invited','accepted','declined','completed')),
        CONSTRAINT ck_college_examiner_person CHECK ((staff_id IS NOT NULL) <> (external_name IS NOT NULL))
    )
    """)
    op.execute("SELECT tenant_rls_policy('college_examiners')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_examiners_session ON college_examiners (school_id, session, course_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_examiners_staff ON college_examiners (staff_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS college_examiners CASCADE")
