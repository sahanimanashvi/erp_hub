"""LMS core tables + RLS.

Self-contained tenant_rls_policy (no boot-order dependency). One statement per
execute() (asyncpg). References to ERP rows are plain UUIDs (no cross-service FK).

Revision ID: 0001_lms_core
Revises:
Create Date: 2026-07-02
"""
from alembic import op

revision = "0001_lms_core"
down_revision = None
branch_labels = None
depends_on = None

RLS_HELPER = """
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""

TABLES = ["courses", "lessons", "assignments", "submissions", "grades", "exams", "exam_results"]

DDL = [
    """
    CREATE TABLE courses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        title varchar(200) NOT NULL,
        description text,
        subject_id uuid, section_id uuid, teacher_id uuid, academic_year_id uuid,
        status varchar(16) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE lessons (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title varchar(200) NOT NULL,
        position integer NOT NULL DEFAULT 0,
        content_type varchar(16) NOT NULL DEFAULT 'text',
        body text, content_url varchar(1024),
        is_published boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE assignments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title varchar(200) NOT NULL,
        description text,
        due_date timestamptz,
        max_points integer NOT NULL DEFAULT 100,
        is_published boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE submissions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_id uuid NOT NULL,
        content text, attachment_url varchar(1024),
        submitted_at timestamptz NOT NULL DEFAULT now(),
        status varchar(16) NOT NULL DEFAULT 'submitted',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_submission_assignment_student UNIQUE (assignment_id, student_id)
    )
    """,
    """
    CREATE TABLE grades (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        submission_id uuid NOT NULL UNIQUE REFERENCES submissions(id) ON DELETE CASCADE,
        points numeric(6,2) NOT NULL,
        feedback text,
        graded_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE exams (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid REFERENCES courses(id) ON DELETE CASCADE,
        subject_id uuid,
        title varchar(200) NOT NULL,
        exam_type varchar(16) NOT NULL DEFAULT 'unit',
        exam_date date,
        max_marks integer NOT NULL DEFAULT 100,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE exam_results (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        exam_id uuid NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
        student_id uuid NOT NULL,
        marks_obtained numeric(6,2) NOT NULL,
        grade_letter varchar(4), remarks varchar(255),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_result_exam_student UNIQUE (exam_id, student_id)
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_courses_section_id ON courses(section_id)",
    "CREATE INDEX ix_lessons_course_id ON lessons(course_id)",
    "CREATE INDEX ix_assignments_course_id ON assignments(course_id)",
    "CREATE INDEX ix_submissions_assignment_id ON submissions(assignment_id)",
    "CREATE INDEX ix_submissions_student_id ON submissions(student_id)",
    "CREATE INDEX ix_exam_results_exam_id ON exam_results(exam_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for ddl in DDL:
        op.execute(ddl)
    for idx in INDEXES:
        op.execute(idx)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {tbl} TO skolar_app")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
