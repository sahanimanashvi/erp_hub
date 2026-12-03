"""Online Exams & Quizzes — scheduled online assessments per section.

Revision ID: 0013_online_exams
Revises: 0012_homework
Create Date: 2026-07-18
"""
from alembic import op

revision = "0013_online_exams"
down_revision = "0012_homework"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS online_exams (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
            subject_id uuid REFERENCES subjects(id) ON DELETE SET NULL,
            teacher_id uuid REFERENCES staff(id) ON DELETE SET NULL,
            title varchar(256) NOT NULL,
            exam_type varchar(16) NOT NULL DEFAULT 'exam',
            scheduled_at timestamptz,
            duration_mins integer NOT NULL DEFAULT 60,
            total_marks integer NOT NULL DEFAULT 100,
            pass_marks integer NOT NULL DEFAULT 35,
            num_questions integer NOT NULL DEFAULT 0,
            total_students integer NOT NULL DEFAULT 0,
            participants integer NOT NULL DEFAULT 0,
            status varchar(16) NOT NULL DEFAULT 'scheduled',
            instructions varchar(1024),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_exam_school ON online_exams (school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_exam_section ON online_exams (section_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_online_exam_status ON online_exams (status)")
    op.execute("SELECT tenant_rls_policy('online_exams')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS online_exams")
