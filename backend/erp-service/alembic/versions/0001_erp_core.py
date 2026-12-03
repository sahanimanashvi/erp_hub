"""ERP core tables + RLS.

Self-contained: (re)defines the tenant_rls_policy helper so this service has no
boot-order dependency on tenancy-service. Every table is tenant-scoped and gets
the standard isolation policy. One statement per execute() (asyncpg constraint).

Revision ID: 0001_erp_core
Revises:
Create Date: 2026-07-01
"""
from alembic import op

revision = "0001_erp_core"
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

TABLES = [
    "academic_years", "classes", "staff", "subjects", "sections",
    "students", "guardians", "student_guardians", "timetable_slots",
]

DDL: list[str] = [
    """
    CREATE TABLE academic_years (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(32) NOT NULL,
        start_date date, end_date date,
        is_current boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_ay_school_name UNIQUE (school_id, name)
    )
    """,
    """
    CREATE TABLE classes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(64) NOT NULL,
        level integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_class_school_name UNIQUE (school_id, name)
    )
    """,
    """
    CREATE TABLE staff (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid,
        employee_no varchar(32) NOT NULL,
        first_name varchar(128) NOT NULL,
        last_name varchar(128),
        email varchar(320), phone varchar(32),
        designation varchar(64) NOT NULL DEFAULT 'Teacher',
        status varchar(16) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_staff_school_empno UNIQUE (school_id, employee_no)
    )
    """,
    """
    CREATE TABLE subjects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(128) NOT NULL,
        code varchar(32) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_subject_school_code UNIQUE (school_id, code)
    )
    """,
    """
    CREATE TABLE sections (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        name varchar(16) NOT NULL,
        capacity integer NOT NULL DEFAULT 40,
        class_teacher_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_section_class_name UNIQUE (school_id, class_id, name)
    )
    """,
    """
    CREATE TABLE students (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid,
        admission_no varchar(32) NOT NULL,
        first_name varchar(128) NOT NULL,
        last_name varchar(128),
        gender varchar(16), date_of_birth date, roll_no varchar(16),
        section_id uuid REFERENCES sections(id) ON DELETE SET NULL,
        academic_year_id uuid REFERENCES academic_years(id) ON DELETE SET NULL,
        status varchar(16) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_student_school_admno UNIQUE (school_id, admission_no)
    )
    """,
    """
    CREATE TABLE guardians (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid,
        first_name varchar(128) NOT NULL,
        last_name varchar(128),
        relation varchar(32) NOT NULL DEFAULT 'parent',
        phone varchar(32), email varchar(320),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE student_guardians (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        guardian_id uuid NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
        is_primary boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_student_guardian UNIQUE (student_id, guardian_id)
    )
    """,
    """
    CREATE TABLE timetable_slots (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
        subject_id uuid NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        teacher_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        day_of_week integer NOT NULL,
        period_no integer NOT NULL,
        start_time time, end_time time,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_slot_section_day_period UNIQUE (section_id, day_of_week, period_no)
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_students_section_id ON students(section_id)",
    "CREATE INDEX ix_students_school_id ON students(school_id)",
    "CREATE INDEX ix_staff_school_id ON staff(school_id)",
    "CREATE INDEX ix_sections_school_id ON sections(school_id)",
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
