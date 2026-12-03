"""Online classes as a real table, with a Zoom meeting behind each one.

The module shipped on `module_records`, the generic JSONB store, because it had
no backend of its own. That store cannot hold a Zoom integration: creating a
meeting needs the school's OAuth secret, which can never reach a browser, and
the generic CRUD endpoint has no idea what an online class is. So the module
gets its table, and with it somewhere to keep what Zoom returns.

`zoom_join_url` is what gets shared. `zoom_start_url` is deliberately NOT stored:
Zoom's host link embeds a short-lived token that grants host control, and a
column full of them is a credential leak waiting to be selected.

Existing rows are carried over rather than abandoned — the JSONB already held
both the ids and the display labels, which is what makes the copy lossless. They
arrive with zoom_status 'none': no meeting was ever booked for them (the link
they carried was a placeholder), and the API books one on next edit.

Revision ID: 0037_online_classes
Revises: 0036_student_ratings
Create Date: 2026-08-19
"""
from alembic import op

revision = "0037_online_classes"
down_revision = "0036_student_ratings"
branch_labels = None
depends_on = None

MODULE = "online-class"


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS online_classes (
            id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id         uuid NOT NULL,
            title             varchar(256) NOT NULL,
            academic_year_id  uuid,
            class_id          uuid,
            section_id        uuid REFERENCES sections(id) ON DELETE SET NULL,
            subject_id        uuid REFERENCES subjects(id) ON DELETE SET NULL,
            teacher_id        uuid REFERENCES staff(id) ON DELETE SET NULL,
            -- Labels captured when the class was scheduled, so a past class stays
            -- readable after a teacher leaves or a subject is renamed.
            session_name      varchar(64)  NOT NULL DEFAULT '',
            class_name        varchar(64)  NOT NULL DEFAULT '',
            section_name      varchar(64)  NOT NULL DEFAULT '',
            subject_name      varchar(128) NOT NULL DEFAULT '',
            teacher_name      varchar(128) NOT NULL DEFAULT '',
            class_date        date NOT NULL,
            start_time        time NOT NULL,
            end_time          time NOT NULL,
            -- What Zoom gave back. `none` = never booked, `error` = the call
            -- failed and the class saved anyway, `booked` = a live meeting.
            zoom_status       varchar(16) NOT NULL DEFAULT 'none',
            zoom_meeting_id   varchar(32),
            zoom_join_url     varchar(1024),
            zoom_error        text,
            -- A link pasted by hand. Wins over the generated one, so a school
            -- that books meetings outside the ERP is not forced through it.
            manual_link       varchar(1024),
            created_by        uuid,
            created_at        timestamptz NOT NULL DEFAULT now(),
            updated_at        timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_classes_school ON online_classes (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_classes_date ON online_classes (class_date)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_classes_teacher ON online_classes (teacher_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_classes_created_by ON online_classes (created_by)")

    # Carry the JSONB rows over BEFORE the RLS policy goes on. A migration runs
    # without a tenant context, so an INSERT under the policy is refused with
    # "new row violates row-level security policy" — the rows carry a school_id
    # but nothing has told the session which school it is acting as.
    #
    # Guarded on the shape rather than assumed: a row missing a date or either
    # time cannot be placed on a calendar, and casting it would abort the whole
    # migration.
    op.execute(
        f"""
        INSERT INTO online_classes (
            school_id, title, academic_year_id, class_id, section_id, subject_id, teacher_id,
            session_name, class_name, section_name, subject_name, teacher_name,
            class_date, start_time, end_time, manual_link, created_by, created_at
        )
        SELECT
            r.school_id,
            left(coalesce(nullif(r.data->>'title', ''), 'Online class'), 256),
            nullif(r.data->>'sessionId', '')::uuid,
            nullif(r.data->>'classId', '')::uuid,
            nullif(r.data->>'sectionId', '')::uuid,
            nullif(r.data->>'subjectId', '')::uuid,
            nullif(r.data->>'teacherId', '')::uuid,
            left(coalesce(r.data->>'session', ''), 64),
            left(coalesce(r.data->>'className', ''), 64),
            left(coalesce(r.data->>'section', ''), 64),
            left(coalesce(r.data->>'subject', ''), 128),
            left(coalesce(r.data->>'teacher', ''), 128),
            (r.data->>'date')::date,
            (r.data->>'startTime')::time,
            (r.data->>'endTime')::time,
            nullif(r.data->>'link', ''),
            r.created_by,
            r.created_at
        FROM module_records r
        WHERE r.module = '{MODULE}'
          AND r.data->>'date' ~ '^\\d{{4}}-\\d{{2}}-\\d{{2}}$'
          AND r.data->>'startTime' ~ '^\\d{{2}}:\\d{{2}}'
          AND r.data->>'endTime' ~ '^\\d{{2}}:\\d{{2}}'
        """
    )
    # The originals go, so the two stores cannot disagree about the schedule.
    op.execute(f"DELETE FROM module_records WHERE module = '{MODULE}'")

    # Same tenant isolation as every other ERP table, applied last so the
    # backfill above ran as the migration and everything after it is governed.
    op.execute("SELECT tenant_rls_policy('online_classes')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS online_classes")
