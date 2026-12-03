"""Quiz-taking engine on top of online_exams: MCQ questions + one auto-graded
student attempt per exam.

  exam_questions  — MCQ (text, options[], correct_index, marks, position)
  exam_attempts   — a student's attempt: answers{qid:idx}, score, status

Revision ID: 0017_exam_questions_attempts
Revises: 0016_course_materials
Create Date: 2026-07-28
"""
from alembic import op

revision = "0017_exam_questions_attempts"
down_revision = "0016_course_materials"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS exam_questions (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            exam_id uuid NOT NULL REFERENCES online_exams(id) ON DELETE CASCADE,
            text text NOT NULL,
            options jsonb NOT NULL DEFAULT '[]'::jsonb,
            correct_index integer NOT NULL DEFAULT 0,
            marks integer NOT NULL DEFAULT 1,
            position integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_questions_exam ON exam_questions (school_id, exam_id, position)")
    op.execute("SELECT tenant_rls_policy('exam_questions')")

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS exam_attempts (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            exam_id uuid NOT NULL REFERENCES online_exams(id) ON DELETE CASCADE,
            student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            status varchar(16) NOT NULL DEFAULT 'in_progress',
            score integer NOT NULL DEFAULT 0,
            max_score integer NOT NULL DEFAULT 0,
            answers jsonb NOT NULL DEFAULT '{}'::jsonb,
            started_at timestamptz NOT NULL DEFAULT now(),
            submitted_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_exam_attempt UNIQUE (exam_id, student_id)
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_exam_attempts_exam ON exam_attempts (school_id, exam_id)")
    op.execute("SELECT tenant_rls_policy('exam_attempts')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS exam_attempts")
    op.execute("DROP TABLE IF EXISTS exam_questions")
