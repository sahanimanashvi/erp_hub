"""Who teaches each college course, batch by batch.

  college_course_teachers   a staff member teaching a course to a batch. A teacher
                            records class attendance and marks only for the courses
                            and batches they are assigned here.

Revision ID: 0071_college_teaching
Revises: 0070_college_attendance
Create Date: 2026-10-14
"""
from alembic import op

revision = "0071_college_teaching"
down_revision = "0070_college_attendance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_course_teachers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        batch_id uuid NOT NULL REFERENCES college_batches(id) ON DELETE CASCADE,
        staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_course_teacher UNIQUE (course_id, batch_id, staff_id)
    )
    """)
    op.execute("SELECT tenant_rls_policy('college_course_teachers')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_course_teachers_staff ON college_course_teachers (school_id, staff_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS college_course_teachers CASCADE")
