"""Homework & Assignments — per-section tasks with submission tracking.

Revision ID: 0012_homework
Revises: 0011_timetable_breaks
Create Date: 2026-07-18
"""
from alembic import op

revision = "0012_homework"
down_revision = "0011_timetable_breaks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS homework_tasks (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
            subject_id uuid REFERENCES subjects(id) ON DELETE SET NULL,
            teacher_id uuid REFERENCES staff(id) ON DELETE SET NULL,
            title varchar(256) NOT NULL,
            task_type varchar(16) NOT NULL DEFAULT 'homework',
            assigned_date date NOT NULL DEFAULT current_date,
            due_date date,
            total_students integer NOT NULL DEFAULT 0,
            submissions_count integer NOT NULL DEFAULT 0,
            late_count integer NOT NULL DEFAULT 0,
            reviewed_count integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_homework_school ON homework_tasks (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_homework_section ON homework_tasks (section_id)")
    op.execute("SELECT tenant_rls_policy('homework_tasks')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS homework_tasks")
