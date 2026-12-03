"""Streams, richer sections, and enrollment as its own entity.

Master spec §10 and §14.

§10: a large school streams Class 11 into Science / Commerce / Humanities before
it reaches sections, and "never force a stream where the school does not use one"
— so ``sections.stream_id`` is nullable and a small school never sees the layer.
Sections also gain the fields §10 lists and did not have: code, room, an
assistant teacher and an active flag.

§14, called mandatory there: Student is a permanent identity and Enrollment is
the session-specific academic relationship. Until now a student carried
``section_id`` and ``academic_year_id`` directly, so last year's class was
overwritten the moment they were promoted and no historical answer — which
section was this child in when that mark was given — could be reconstructed.

``student_enrollments`` is backfilled one row per student from what they carry
now, dated from their admission date where one is known. The columns on
``students`` stay, as the denormalised pointer to the current enrollment: every
existing query reads them, and breaking those to prove a point about
normalisation would take the ERP down for a weekend.

Revision ID: 0051_streams_enrollments
Revises: 0050_custom_fields
Create Date: 2026-09-26
"""
from alembic import op

revision = "0051_streams_enrollments"
down_revision = "0050_custom_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ---- Streams (optional layer between class and section) ----
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS streams (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
            academic_year_id uuid,
            name varchar(64) NOT NULL,
            code varchar(32),
            description text,
            display_order integer NOT NULL DEFAULT 0,
            is_enabled boolean NOT NULL DEFAULT true,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_stream_class_name UNIQUE (school_id, class_id, name)
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('streams')")

    # ---- Sections: the fields §10 asks for ----
    op.execute(
        "ALTER TABLE sections ADD COLUMN IF NOT EXISTS stream_id uuid "
        "REFERENCES streams(id) ON DELETE SET NULL"
    )
    op.execute("ALTER TABLE sections ADD COLUMN IF NOT EXISTS code varchar(32)")
    op.execute("ALTER TABLE sections ADD COLUMN IF NOT EXISTS room varchar(64)")
    op.execute(
        "ALTER TABLE sections ADD COLUMN IF NOT EXISTS assistant_teacher_id uuid "
        "REFERENCES staff(id) ON DELETE SET NULL"
    )
    op.execute(
        "ALTER TABLE sections ADD COLUMN IF NOT EXISTS is_enabled boolean NOT NULL DEFAULT true"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_sections_stream ON sections (stream_id)")

    # ---- Enrollment ----
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS student_enrollments (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            academic_year_id uuid NOT NULL REFERENCES academic_years(id) ON DELETE RESTRICT,
            class_id uuid REFERENCES classes(id) ON DELETE SET NULL,
            stream_id uuid REFERENCES streams(id) ON DELETE SET NULL,
            section_id uuid REFERENCES sections(id) ON DELETE SET NULL,
            roll_no varchar(16),
            admission_no varchar(32),
            enrolled_on date,
            left_on date,
            status varchar(16) NOT NULL DEFAULT 'active',
            house_id uuid,
            category varchar(32),
            uses_transport boolean NOT NULL DEFAULT false,
            uses_hostel boolean NOT NULL DEFAULT false,
            -- The one enrollment the portals mean by "this student's class". Exactly
            -- one per student is enforced by a partial unique index below, so
            -- "which is current" can never become a judgement call.
            is_current boolean NOT NULL DEFAULT false,
            notes text,
            promoted_from_id uuid REFERENCES student_enrollments(id) ON DELETE SET NULL,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_enrollment_student_session UNIQUE (school_id, student_id, academic_year_id),
            CONSTRAINT ck_enrollment_status CHECK (status IN (
                'active', 'promoted', 'transferred', 'withdrawn', 'completed', 'cancelled'
            )),
            CONSTRAINT ck_enrollment_dates CHECK (left_on IS NULL OR enrolled_on IS NULL
                                                  OR left_on >= enrolled_on)
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('student_enrollments')")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_one_current "
        "ON student_enrollments (school_id, student_id) WHERE is_current"
    )
    # The roster query: this session's section, in roll order.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_enrollment_session_section "
        "ON student_enrollments (school_id, academic_year_id, section_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_enrollment_student "
        "ON student_enrollments (school_id, student_id)"
    )
    # A roll number is unique inside a section for a session, which is what makes
    # it usable as a class list position. Partial, because a student may not have
    # one yet and NULLs must not collide.
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_roll "
        "ON student_enrollments (school_id, academic_year_id, section_id, roll_no) "
        "WHERE roll_no IS NOT NULL AND section_id IS NOT NULL"
    )

    # ---- Backfill: one enrollment per student, from what they carry today ----
    #
    # The session is the student's own where they have one, else the school's
    # current session — a student with neither cannot be enrolled anywhere and is
    # skipped rather than given a made-up session.
    #
    # Roll numbers are NOT carried across: today's are unique per school at best
    # and would collide under the new per-section key, failing the whole
    # migration. They stay on students.roll_no and are set on an enrollment when
    # the school next edits it.
    op.execute(
        """
        INSERT INTO student_enrollments
            (school_id, student_id, academic_year_id, class_id, section_id,
             admission_no, enrolled_on, status, is_current)
        SELECT s.school_id,
               s.id,
               COALESCE(s.academic_year_id, cur.id),
               sec.class_id,
               s.section_id,
               s.admission_no,
               COALESCE(s.orig_admission_date, s.created_at::date),
               CASE WHEN s.status = 'active' THEN 'active'
                    WHEN s.status = 'graduated' THEN 'completed'
                    WHEN s.status = 'transferred' THEN 'transferred'
                    ELSE 'withdrawn' END,
               true
          FROM students s
          LEFT JOIN sections sec ON sec.id = s.section_id
          LEFT JOIN LATERAL (
              SELECT ay.id FROM academic_years ay
               WHERE ay.school_id = s.school_id AND ay.is_current
               ORDER BY ay.start_date DESC NULLS LAST LIMIT 1
          ) cur ON true
         WHERE COALESCE(s.academic_year_id, cur.id) IS NOT NULL
        ON CONFLICT (school_id, student_id, academic_year_id) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS student_enrollments")
    op.execute("DROP INDEX IF EXISTS ix_sections_stream")
    for col in ("stream_id", "code", "room", "assistant_teacher_id", "is_enabled"):
        op.execute(f"ALTER TABLE sections DROP COLUMN IF EXISTS {col}")
    op.execute("DROP TABLE IF EXISTS streams")
