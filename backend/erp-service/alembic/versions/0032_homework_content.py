"""Homework content + a real submission table.

`homework_tasks` could only carry a 256-char title, so the Create Homework screen's
description, draft/published state, notification toggle and "student upload allowed"
switch had nowhere to live — the screen collected them and threw them away.

Progress was worse: `submissions_count` / `late_count` / `reviewed_count` were plain
integers a teacher typed in by hand, so nothing recorded WHICH student handed work in,
when, or what they handed in. `homework_submissions` makes that real — one row per
student per task, upserted on re-submission — and the counters on the task become a
cache the API recomputes from it.

Additive and idempotent. Existing tasks default to `published` (they are already
visible to students, and defaulting them to draft would silently retract every live
assignment) with uploads allowed.

Revision ID: 0032_homework_content
Revises: 0031_subject_details
Create Date: 2026-08-17
"""
from alembic import op

revision = "0032_homework_content"
down_revision = "0031_subject_details"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE homework_tasks
            ADD COLUMN IF NOT EXISTS description       text        NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS publish_status    varchar(16) NOT NULL DEFAULT 'published',
            ADD COLUMN IF NOT EXISTS allow_upload      boolean     NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS notify            boolean     NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS academic_year_id  uuid
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS homework_submissions (
            id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id    uuid NOT NULL,
            task_id      uuid NOT NULL REFERENCES homework_tasks(id) ON DELETE CASCADE,
            student_id   uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            content      text NOT NULL DEFAULT '',
            attachments  jsonb NOT NULL DEFAULT '[]',
            submitted_at timestamptz NOT NULL DEFAULT now(),
            is_late      boolean NOT NULL DEFAULT false,
            status       varchar(16) NOT NULL DEFAULT 'submitted',
            grade        varchar(32),
            feedback     text,
            reviewed_at  timestamptz,
            reviewed_by  uuid,
            created_at   timestamptz NOT NULL DEFAULT now(),
            updated_at   timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    # One submission per student per task — a re-submission updates the row rather
    # than stacking, which is what the counters assume.
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_hw_submission_task_student "
        "ON homework_submissions (task_id, student_id)"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_hw_submissions_school ON homework_submissions (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_hw_submissions_student ON homework_submissions (student_id)")
    # Same tenant isolation as homework_tasks and exam_attempts — student work is
    # exactly the kind of row that must never cross a school boundary.
    op.execute("SELECT tenant_rls_policy('homework_submissions')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS homework_submissions")
    op.execute(
        """
        ALTER TABLE homework_tasks
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS publish_status,
            DROP COLUMN IF EXISTS allow_upload,
            DROP COLUMN IF EXISTS notify,
            DROP COLUMN IF EXISTS academic_year_id
        """
    )
