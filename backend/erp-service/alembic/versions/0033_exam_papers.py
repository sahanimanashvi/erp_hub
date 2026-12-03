"""Exam datesheet, per-paper marks, and grading schemes.

`erp_exams` was a single row per exam — a name, a type, a date range and a
free-text "subject scope". There was no paper: no per-subject date, time, room or
max marks. Everything downstream was blocked on that absence, which is why Hall
Ticket, Sitting Plan, Attendance Card, Grading Setup and most of Result
Management were mockups — they had nothing real to render.

Three tables close it:

  exam_papers     — the datesheet: one row per subject sat, with when/where/marks
  exam_marks      — one student's mark for one paper (unique per pair)
  grading_schemes — percentage bands → grade letters, so `grade_letter` stops
                    being free text a teacher types per row

`erp_exams.marks_status` and `pass_pct` become derived from exam_marks instead of
being typed in by hand, and `published_at` records when results actually went out.

Additive and idempotent; existing exams simply have no papers until one is added.

Revision ID: 0033_exam_papers
Revises: 0032_homework_content
Create Date: 2026-08-17
"""
from alembic import op

revision = "0033_exam_papers"
down_revision = "0032_homework_content"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE erp_exams
            ADD COLUMN IF NOT EXISTS grading_scheme_id uuid,
            ADD COLUMN IF NOT EXISTS published_at      timestamptz,
            ADD COLUMN IF NOT EXISTS instructions      text NOT NULL DEFAULT ''
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS grading_schemes (
            id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id   uuid NOT NULL,
            name        varchar(128) NOT NULL,
            description text NOT NULL DEFAULT '',
            -- [{grade, min_pct, max_pct, points, remark}] ordered high → low.
            bands       jsonb NOT NULL DEFAULT '[]',
            is_default  boolean NOT NULL DEFAULT false,
            is_enabled  boolean NOT NULL DEFAULT true,
            created_at  timestamptz NOT NULL DEFAULT now(),
            updated_at  timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_grading_schemes_school ON grading_schemes (school_id)")
    op.execute("SELECT tenant_rls_policy('grading_schemes')")

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS exam_papers (
            id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id   uuid NOT NULL,
            exam_id     uuid NOT NULL REFERENCES erp_exams(id) ON DELETE CASCADE,
            subject_id  uuid REFERENCES subjects(id) ON DELETE SET NULL,
            -- Denormalised so a paper still reads correctly if the subject row is
            -- renamed or removed; the datesheet is a historical document.
            subject_name varchar(128) NOT NULL DEFAULT '',
            paper_date  date,
            start_time  time,
            end_time    time,
            room        varchar(64),
            max_marks   numeric(6,2) NOT NULL DEFAULT 100,
            pass_marks  numeric(6,2) NOT NULL DEFAULT 33,
            position    integer NOT NULL DEFAULT 0,
            created_at  timestamptz NOT NULL DEFAULT now(),
            updated_at  timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_papers_exam ON exam_papers (exam_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_papers_school ON exam_papers (school_id)")
    op.execute("SELECT tenant_rls_policy('exam_papers')")

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS exam_marks (
            id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id      uuid NOT NULL,
            paper_id       uuid NOT NULL REFERENCES exam_papers(id) ON DELETE CASCADE,
            student_id     uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            marks_obtained numeric(6,2),
            is_absent      boolean NOT NULL DEFAULT false,
            grade_letter   varchar(8),
            remarks        varchar(255),
            created_at     timestamptz NOT NULL DEFAULT now(),
            updated_at     timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_exam_mark_paper_student "
        "ON exam_marks (paper_id, student_id)"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_marks_student ON exam_marks (student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_marks_school ON exam_marks (school_id)")
    op.execute("SELECT tenant_rls_policy('exam_marks')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS exam_marks")
    op.execute("DROP TABLE IF EXISTS exam_papers")
    op.execute("DROP TABLE IF EXISTS grading_schemes")
    op.execute(
        """
        ALTER TABLE erp_exams
            DROP COLUMN IF EXISTS grading_scheme_id,
            DROP COLUMN IF EXISTS published_at,
            DROP COLUMN IF EXISTS instructions
        """
    )
