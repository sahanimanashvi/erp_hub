"""The hostel as a register of who sleeps where, who has gone out, what is broken and
what is for dinner.

  hostel_rooms         a room in a block: its type, floor, number of beds, who it
                       is for, and whether it is in use
  hostel_allocations   a student in a bed, from a date until they leave it, with the
                       meal plan and the monthly fee they are billed
  hostel_passes        leaving the hostel: an outing (back the same day) or leave
                       (going home), requested, approved or refused, then the time
                       out and the time back, which is the in / out register
  hostel_complaints    something wrong in a room or the hostel, who is on it, and how
                       it was put right
  hostel_menu          the mess's weekly menu: for each day and meal, what is served

Blocks, room types, meal plans and wardens stay where Hostel Setup keeps them.

Revision ID: 0063_hostel
Revises: 0062_staff_moves
Create Date: 2026-10-13
"""
from alembic import op

revision = "0063_hostel"
down_revision = "0062_staff_moves"
branch_labels = None
depends_on = None

TABLES = ("hostel_rooms", "hostel_allocations", "hostel_passes", "hostel_complaints", "hostel_menu")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS hostel_rooms (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        block varchar(80) NOT NULL,
        room_no varchar(20) NOT NULL,
        floor varchar(20),
        room_type varchar(80),
        beds integer NOT NULL DEFAULT 2,
        for_gender varchar(8) NOT NULL DEFAULT 'any',
        status varchar(12) NOT NULL DEFAULT 'active',
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_hostel_room UNIQUE (school_id, block, room_no),
        CONSTRAINT ck_hostel_room_beds CHECK (beds BETWEEN 1 AND 40),
        CONSTRAINT ck_hostel_room_status CHECK (status IN ('active','maintenance','closed')),
        CONSTRAINT ck_hostel_room_gender CHECK (for_gender IN ('any','boys','girls'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS hostel_allocations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        room_id uuid NOT NULL REFERENCES hostel_rooms(id) ON DELETE RESTRICT,
        bed_no integer NOT NULL,
        from_date date NOT NULL,
        to_date date,
        meal_plan varchar(80),
        monthly_fee numeric(12,2) NOT NULL DEFAULT 0,
        status varchar(8) NOT NULL DEFAULT 'active',
        ended_reason varchar(200),
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_hostel_alloc_status CHECK (status IN ('active','ended')),
        CONSTRAINT ck_hostel_alloc_fee CHECK (monthly_fee >= 0)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS hostel_passes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        pass_no varchar(20),
        kind varchar(8) NOT NULL DEFAULT 'outing',
        reason varchar(300) NOT NULL,
        going_to varchar(200),
        escort_name varchar(120),
        escort_relation varchar(40),
        escort_phone varchar(20),
        leave_from timestamptz NOT NULL,
        return_by timestamptz NOT NULL,
        status varchar(10) NOT NULL DEFAULT 'requested',
        decided_by uuid,
        decided_at timestamptz,
        refusal_reason varchar(300),
        out_at timestamptz,
        in_at timestamptz,
        notes text,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_hostel_pass_kind CHECK (kind IN ('outing','leave')),
        CONSTRAINT ck_hostel_pass_status CHECK (status IN ('requested','approved','refused','out','returned','cancelled')),
        CONSTRAINT ck_hostel_pass_window CHECK (return_by > leave_from)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS hostel_complaints (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        room_id uuid REFERENCES hostel_rooms(id) ON DELETE SET NULL,
        student_id uuid REFERENCES students(id) ON DELETE SET NULL,
        category varchar(20) NOT NULL DEFAULT 'maintenance',
        description text NOT NULL,
        priority varchar(8) NOT NULL DEFAULT 'normal',
        status varchar(12) NOT NULL DEFAULT 'open',
        assigned_to varchar(120),
        resolution text,
        raised_on date NOT NULL DEFAULT CURRENT_DATE,
        resolved_on date,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_hostel_complaint_cat CHECK (category IN ('maintenance','electrical','plumbing','furniture','cleanliness','food','security','discipline','other')),
        CONSTRAINT ck_hostel_complaint_pri CHECK (priority IN ('low','normal','high','urgent')),
        CONSTRAINT ck_hostel_complaint_status CHECK (status IN ('open','in_progress','resolved','closed'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS hostel_menu (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        weekday smallint NOT NULL,
        meal varchar(12) NOT NULL,
        items text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_hostel_menu UNIQUE (school_id, weekday, meal),
        CONSTRAINT ck_hostel_menu_day CHECK (weekday BETWEEN 0 AND 6),
        CONSTRAINT ck_hostel_menu_meal CHECK (meal IN ('breakfast','lunch','snacks','dinner'))
    )
    """,
]

INDEXES = [
    # One bed, one student, at a time; one bed per student at a time.
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_hostel_bed_active ON hostel_allocations (room_id, bed_no) WHERE status = 'active'",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_hostel_student_active ON hostel_allocations (student_id) WHERE status = 'active'",
    "CREATE INDEX IF NOT EXISTS ix_hostel_pass_student ON hostel_passes (school_id, student_id, leave_from DESC)",
    "CREATE INDEX IF NOT EXISTS ix_hostel_pass_status ON hostel_passes (school_id, status)",
    "CREATE INDEX IF NOT EXISTS ix_hostel_complaint_status ON hostel_complaints (school_id, status)",
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    for stmt in INDEXES:
        op.execute(stmt)


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
