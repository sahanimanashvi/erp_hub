"""The live classroom: online classes run on the school's own LiveKit server.

An online class could only point at a meeting somewhere else (Zoom, a pasted
link, a public Jitsi room). It now also has a life of its own:

  * ``platform`` — ``classroom`` (our live room: video, the teaching board,
    recording) or ``external`` (Zoom / pasted link, as every existing row is).
  * ``status`` — scheduled → live → ended, or cancelled.
  * the timetable period it was started from, when there was one.
  * what the class was told and when (``notices``, ``reminded_at``), so the
    reminder sweep never sends twice.
  * the recording, and the board as the teacher left it.

``online_class_attendees`` records who came and for how long, from the media
server's join/leave callbacks.

Additive and idempotent.

Revision ID: 0046_live_classroom
Revises: 0045_homework_marking_guide
Create Date: 2026-09-21
"""

from alembic import op

revision = "0046_live_classroom"
down_revision = "0045_homework_marking_guide"
branch_labels = None
depends_on = None

_COLUMNS = [
    "platform varchar(16) NOT NULL DEFAULT 'external'",
    "status varchar(16) NOT NULL DEFAULT 'scheduled'",
    "timetable_slot_id uuid REFERENCES timetable_slots(id) ON DELETE SET NULL",
    "period_no integer",
    "room_name varchar(128)",
    "started_at timestamptz",
    "ended_at timestamptz",
    "record boolean NOT NULL DEFAULT false",
    "recording_status varchar(16) NOT NULL DEFAULT 'none'",
    "recording_egress_id varchar(64)",
    "recording_file varchar(1024)",
    "recording_seconds integer",
    "recording_bytes bigint",
    "recording_error text",
    "board_state jsonb",
    "board_material_id uuid",
    "notices jsonb NOT NULL DEFAULT '[]'::jsonb",
    "reminded_at timestamptz",
]


def upgrade() -> None:
    for col in _COLUMNS:
        op.execute(f"ALTER TABLE online_classes ADD COLUMN IF NOT EXISTS {col}")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_online_classes_status ON online_classes (status, class_date)"
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS online_class_attendees (
            id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id        uuid NOT NULL,
            online_class_id  uuid NOT NULL REFERENCES online_classes(id) ON DELETE CASCADE,
            user_id          uuid NOT NULL,
            role             varchar(16) NOT NULL,
            student_id       uuid,
            name             varchar(256) NOT NULL DEFAULT '',
            first_joined_at  timestamptz,
            last_joined_at   timestamptz,
            last_left_at     timestamptz,
            seconds          integer NOT NULL DEFAULT 0,
            joins            integer NOT NULL DEFAULT 0,
            in_room          boolean NOT NULL DEFAULT false,
            created_at       timestamptz NOT NULL DEFAULT now(),
            updated_at       timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_online_class_attendee UNIQUE (online_class_id, user_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_online_class_attendees_school "
        "ON online_class_attendees (school_id)"
    )
    op.execute("SELECT tenant_rls_policy('online_class_attendees')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS online_class_attendees")
    op.execute("DROP INDEX IF EXISTS ix_online_classes_status")
    for col in reversed(_COLUMNS):
        op.execute(f"ALTER TABLE online_classes DROP COLUMN IF EXISTS {col.split()[0]}")
