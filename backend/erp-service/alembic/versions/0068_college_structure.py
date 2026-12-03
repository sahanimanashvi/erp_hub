"""The college's academic structure.

  college_departments   teaching departments (Physics, Commerce…) with a head (HOD)
  college_programmes    what the college teaches: B.Sc Computer Science, B.Com, MBA —
                        level, degree, duration, number of semesters, intake
  college_branches      specialisations within a programme (B.Tech → CSE, ECE)
  college_batches       a programme's intake of one year (2025–2029), with the semester
                        it is in now
  college_semesters     the batch's semesters, each with its dates and odd / even term
  college_students      which batch (and branch) a student belongs to, with the
                        university registration number

All new; the school structure (classes, sections) is untouched and goes on working
for schools.

Revision ID: 0068_college_structure
Revises: 0067_budget_capex
Create Date: 2026-10-14
"""
from alembic import op

revision = "0068_college_structure"
down_revision = "0067_budget_capex"
branch_labels = None
depends_on = None

TABLES = ("college_departments", "college_programmes", "college_branches", "college_batches", "college_semesters", "college_students")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS college_departments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(120) NOT NULL,
        code varchar(20) NOT NULL,
        hod_staff_id uuid REFERENCES staff(id) ON DELETE SET NULL,
        description text,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_department_code UNIQUE (school_id, code)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_programmes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        department_id uuid REFERENCES college_departments(id) ON DELETE SET NULL,
        name varchar(160) NOT NULL,
        code varchar(20) NOT NULL,
        level varchar(12) NOT NULL DEFAULT 'ug',
        degree varchar(40),
        duration_years integer NOT NULL DEFAULT 3,
        total_semesters integer NOT NULL DEFAULT 6,
        intake integer,
        regulation varchar(60),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_programme_code UNIQUE (school_id, code),
        CONSTRAINT ck_college_programme_level CHECK (level IN ('ug','pg','diploma','certificate','phd')),
        CONSTRAINT ck_college_programme_length CHECK (duration_years BETWEEN 1 AND 7 AND total_semesters BETWEEN 1 AND 14)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_branches (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        programme_id uuid NOT NULL REFERENCES college_programmes(id) ON DELETE CASCADE,
        name varchar(120) NOT NULL,
        code varchar(20) NOT NULL,
        intake integer,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_branch_code UNIQUE (programme_id, code)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_batches (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        programme_id uuid NOT NULL REFERENCES college_programmes(id) ON DELETE RESTRICT,
        name varchar(60) NOT NULL,
        start_year integer NOT NULL,
        end_year integer NOT NULL,
        current_semester integer NOT NULL DEFAULT 1,
        status varchar(12) NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_batch UNIQUE (programme_id, start_year),
        CONSTRAINT ck_college_batch_status CHECK (status IN ('active','graduated','closed'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_semesters (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        batch_id uuid NOT NULL REFERENCES college_batches(id) ON DELETE CASCADE,
        number integer NOT NULL,
        term varchar(4) NOT NULL,
        start_date date,
        end_date date,
        status varchar(10) NOT NULL DEFAULT 'upcoming',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_semester UNIQUE (batch_id, number),
        CONSTRAINT ck_college_semester_term CHECK (term IN ('odd','even')),
        CONSTRAINT ck_college_semester_status CHECK (status IN ('upcoming','current','completed'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_students (
        student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        batch_id uuid NOT NULL REFERENCES college_batches(id) ON DELETE RESTRICT,
        branch_id uuid REFERENCES college_branches(id) ON DELETE SET NULL,
        university_reg_no varchar(40),
        admitted_on date,
        status varchar(12) NOT NULL DEFAULT 'studying',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_student_status CHECK (status IN ('studying','graduated','left','detained'))
    )
    """,
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_students_batch ON college_students (school_id, batch_id)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_college_reg_no ON college_students (school_id, university_reg_no) WHERE university_reg_no IS NOT NULL")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
