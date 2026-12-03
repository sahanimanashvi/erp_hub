"""College courses, registration, marks and results.

  college_courses           a programme's course in a semester: code, title, credits,
                            core / elective / lab / project, L-T-P hours, the internal
                            and external maximum and what is needed to pass each
  college_components        how a course is assessed: Internal Test 1, Assignment,
                            End-semester… each internal or external, with its maximum
                            and how many of the course's marks it is worth
  college_registrations     a student taking a course in a semester (attempt 1, or a
                            later attempt for a backlog)
  college_marks             the marks for one registration in one component
  college_results           the worked-out result of a registration: internal, external,
                            total, grade, grade point, credits, pass; published when the
                            college releases it

Revision ID: 0069_college_courses
Revises: 0068_college_structure
Create Date: 2026-10-14
"""
from alembic import op

revision = "0069_college_courses"
down_revision = "0068_college_structure"
branch_labels = None
depends_on = None

TABLES = ("college_courses", "college_components", "college_registrations", "college_marks", "college_results")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS college_courses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        programme_id uuid NOT NULL REFERENCES college_programmes(id) ON DELETE CASCADE,
        branch_id uuid REFERENCES college_branches(id) ON DELETE SET NULL,
        department_id uuid REFERENCES college_departments(id) ON DELETE SET NULL,
        semester_no integer NOT NULL,
        code varchar(20) NOT NULL,
        title varchar(200) NOT NULL,
        kind varchar(10) NOT NULL DEFAULT 'core',
        elective_group varchar(60),
        credits numeric(4,1) NOT NULL DEFAULT 4,
        lecture_hours integer NOT NULL DEFAULT 0,
        tutorial_hours integer NOT NULL DEFAULT 0,
        practical_hours integer NOT NULL DEFAULT 0,
        internal_max integer NOT NULL DEFAULT 40,
        external_max integer NOT NULL DEFAULT 60,
        internal_pass integer NOT NULL DEFAULT 0,
        external_pass integer NOT NULL DEFAULT 24,
        total_pass_pct numeric(5,2) NOT NULL DEFAULT 40,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_course_code UNIQUE (programme_id, code),
        CONSTRAINT ck_college_course_kind CHECK (kind IN ('core','elective','lab','project','audit')),
        CONSTRAINT ck_college_course_marks CHECK (internal_max >= 0 AND external_max >= 0 AND internal_max + external_max > 0
            AND internal_pass BETWEEN 0 AND internal_max AND external_pass BETWEEN 0 AND external_max),
        CONSTRAINT ck_college_course_credits CHECK (credits >= 0 AND credits <= 40)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_components (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        name varchar(80) NOT NULL,
        part varchar(8) NOT NULL,
        max_marks numeric(6,2) NOT NULL,
        weightage numeric(6,2) NOT NULL,
        position integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_component_part CHECK (part IN ('internal','external')),
        CONSTRAINT ck_college_component_marks CHECK (max_marks > 0 AND weightage >= 0)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_registrations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE RESTRICT,
        batch_id uuid NOT NULL REFERENCES college_batches(id) ON DELETE RESTRICT,
        semester_no integer NOT NULL,
        attempt integer NOT NULL DEFAULT 1,
        kind varchar(8) NOT NULL DEFAULT 'regular',
        status varchar(10) NOT NULL DEFAULT 'registered',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_registration UNIQUE (student_id, course_id, attempt),
        CONSTRAINT ck_college_registration_kind CHECK (kind IN ('regular','backlog')),
        CONSTRAINT ck_college_registration_status CHECK (status IN ('registered','dropped'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_marks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        registration_id uuid NOT NULL REFERENCES college_registrations(id) ON DELETE CASCADE,
        component_id uuid NOT NULL REFERENCES college_components(id) ON DELETE CASCADE,
        marks numeric(6,2),
        absent boolean NOT NULL DEFAULT false,
        entered_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_mark UNIQUE (registration_id, component_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_results (
        registration_id uuid PRIMARY KEY REFERENCES college_registrations(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        internal numeric(6,2) NOT NULL DEFAULT 0,
        external numeric(6,2) NOT NULL DEFAULT 0,
        total numeric(6,2) NOT NULL DEFAULT 0,
        percent numeric(5,2) NOT NULL DEFAULT 0,
        grade varchar(4) NOT NULL,
        grade_point numeric(4,1) NOT NULL DEFAULT 0,
        credits numeric(4,1) NOT NULL DEFAULT 0,
        passed boolean NOT NULL DEFAULT false,
        reason varchar(120),
        processed_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_courses_sem ON college_courses (school_id, programme_id, semester_no)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_reg_batch ON college_registrations (school_id, batch_id, semester_no)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_reg_course ON college_registrations (school_id, course_id)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
