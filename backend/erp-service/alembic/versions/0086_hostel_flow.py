"""The hostel flow, end to end (Principal bug sheet round 11, BUG-133, BUG-134).

  hostel_allocations.room_fee / mess_fee
                       the two charges a stay's monthly fee is made of: the room's
                       standard charge (its Hostel Setup room type) and the mess
                       charge (its meal plan). monthly_fee stays the total that is
                       billed. NULL on a stay given before this, whose split was never
                       recorded: it reads, and bills, as one hostel fee as before.
  hostel_registrations
                       a student asking for a place in the hostel, for a session,
                       with the room type and meal plan wanted: applied, then
                       allotted when a bed is given, or cancelled; it is closed
                       (left) when the student checks out.

Purely additive: nothing existing is changed or dropped.

Revision ID: 0086_hostel_flow
Revises: 0085_transport_drop_stop
Create Date: 2026-11-28
"""
from alembic import op

revision = "0086_hostel_flow"
down_revision = "0085_transport_drop_stop"
branch_labels = None
depends_on = None

DDL = [
    "ALTER TABLE hostel_allocations ADD COLUMN IF NOT EXISTS room_fee numeric(12,2)",
    "ALTER TABLE hostel_allocations ADD COLUMN IF NOT EXISTS mess_fee numeric(12,2)",
    """
    CREATE TABLE IF NOT EXISTS hostel_registrations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        academic_year_id uuid,
        applied_on date NOT NULL DEFAULT CURRENT_DATE,
        wanted_from date,
        room_type varchar(80),
        meal_plan varchar(80),
        guardian_name varchar(120),
        guardian_phone varchar(20),
        notes text,
        status varchar(12) NOT NULL DEFAULT 'applied',
        allocation_id uuid REFERENCES hostel_allocations(id) ON DELETE SET NULL,
        closed_reason varchar(200),
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_hostel_reg_status CHECK (status IN ('applied','allotted','cancelled','left'))
    )
    """,
]

INDEXES = [
    # One open registration (waiting, or in a bed) per student at a time.
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_hostel_reg_open ON hostel_registrations (student_id) WHERE status IN ('applied','allotted')",
    "CREATE INDEX IF NOT EXISTS ix_hostel_reg_status ON hostel_registrations (school_id, status)",
]

CHECKS = [
    ("hostel_allocations", "ck_hostel_alloc_split", "CHECK ((room_fee IS NULL OR room_fee >= 0) AND (mess_fee IS NULL OR mess_fee >= 0))"),
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    op.execute("SELECT tenant_rls_policy('hostel_registrations')")
    for stmt in INDEXES:
        op.execute(stmt)
    for table, name, body in CHECKS:
        op.execute(
            f"DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '{name}') THEN "
            f"ALTER TABLE {table} ADD CONSTRAINT {name} {body}; END IF; END $$"
        )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS hostel_registrations CASCADE")
    op.execute("ALTER TABLE hostel_allocations DROP CONSTRAINT IF EXISTS ck_hostel_alloc_split")
    op.execute("ALTER TABLE hostel_allocations DROP COLUMN IF EXISTS mess_fee")
    op.execute("ALTER TABLE hostel_allocations DROP COLUMN IF EXISTS room_fee")
