"""College course attendance and the minimum-attendance rule.

  college_classes        a class held for a course and batch on a day (slot 1, 2… when
                         there is more than one), how many hours it counts for, its topic
  college_attendance     each registered student in a class: present, absent, or on duty
                         leave (counted as present)
  college_condonations   a shortage condoned for one registration, with the reason, so
                         the student may sit the end-semester exam

The rule itself (minimum %, the lowest % that may be condoned, whether it blocks the
exam) is the school_settings key "college_attendance".

Revision ID: 0070_college_attendance
Revises: 0069_college_courses
Create Date: 2026-10-14
"""
from alembic import op

revision = "0070_college_attendance"
down_revision = "0069_college_courses"
branch_labels = None
depends_on = None

TABLES = ("college_classes", "college_attendance", "college_condonations")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS college_classes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        batch_id uuid NOT NULL REFERENCES college_batches(id) ON DELETE CASCADE,
        held_on date NOT NULL,
        slot integer NOT NULL DEFAULT 1,
        hours integer NOT NULL DEFAULT 1,
        topic varchar(200),
        taken_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_class UNIQUE (course_id, batch_id, held_on, slot),
        CONSTRAINT ck_college_class_hours CHECK (hours BETWEEN 1 AND 8 AND slot BETWEEN 1 AND 12)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_attendance (
        class_id uuid NOT NULL REFERENCES college_classes(id) ON DELETE CASCADE,
        registration_id uuid NOT NULL REFERENCES college_registrations(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        status varchar(10) NOT NULL DEFAULT 'present',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (class_id, registration_id),
        CONSTRAINT ck_college_attendance_status CHECK (status IN ('present','absent','duty'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS college_condonations (
        registration_id uuid PRIMARY KEY REFERENCES college_registrations(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        reason varchar(300) NOT NULL,
        condoned_by uuid,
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
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_classes_course ON college_classes (school_id, course_id, batch_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_attendance_reg ON college_attendance (registration_id)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
