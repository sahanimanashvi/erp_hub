"""Homework set question by question, answered and marked question by question.

* ``homework_tasks.questions`` — the questions a teacher set, each with its
  marks and the expected answer (teacher-only; stripped on student routes).
* ``homework_submissions.answers`` — the student's answer to each question:
  typed text and/or uploaded pages.
* ``homework_submissions.ai_breakdown`` — the AI's mark and note per question.
* ``homework_submissions.question_marks`` — the teacher's own per-question
  marks, which outrank the AI's and are never overwritten by a re-run.

A task with no questions behaves exactly as before. Additive and idempotent.

Revision ID: 0047_homework_questions
Revises: 0046_live_classroom
Create Date: 2026-09-22
"""

from alembic import op

revision = "0047_homework_questions"
down_revision = "0046_live_classroom"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE homework_tasks ADD COLUMN IF NOT EXISTS questions jsonb NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE homework_submissions ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE homework_submissions ADD COLUMN IF NOT EXISTS ai_breakdown jsonb")
    op.execute("ALTER TABLE homework_submissions ADD COLUMN IF NOT EXISTS question_marks jsonb NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE homework_submissions DROP COLUMN IF EXISTS question_marks")
    op.execute("ALTER TABLE homework_submissions DROP COLUMN IF EXISTS ai_breakdown")
    op.execute("ALTER TABLE homework_submissions DROP COLUMN IF EXISTS answers")
    op.execute("ALTER TABLE homework_tasks DROP COLUMN IF EXISTS questions")
