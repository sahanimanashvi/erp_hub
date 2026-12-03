"""Give a gradebook exam an owner and a class.

``exams`` is the store behind the teacher portal's Gradebook and the "My Mark
Sheets" table on Exams & Report Cards. It held only title / subject / type /
date / max_marks — no teacher, no class, no section — so there was nothing to
scope it by. The consequences were exactly what you would expect from a table
that cannot say whose row it is:

* "My Mark Sheets" listed all 34 sheets in the school, including Class 7 and
  Class 11 sheets belonging to other teachers, under a heading claiming they
  were the reader's own;
* a result could be recorded against any ``student_id`` at all, because the exam
  it hung from named no cohort to check the pupil against.

The three columns are nullable and carry no FK, matching every other
cross-service reference in this schema (the ERP tables are owned by
erp-service). Existing rows keep NULL, which reads as "not scoped" — they stay
visible to the principal and drop out of a teacher's "mine" view rather than
being attributed to whoever looks at them next.

Revision ID: 0003_exam_scope
Revises: 0002_lesson_plans
Create Date: 2026-09-09
"""

from alembic import op

revision = "0003_exam_scope"
down_revision = "0002_lesson_plans"
branch_labels = None
depends_on = None


# One statement per op.execute(). The service runs migrations over asyncpg,
# which prepares every statement it is given and refuses a string holding more
# than one — a single multi-statement block fails with "cannot insert multiple
# commands into a prepared statement", and the migration never applies.
_UPGRADE = [
    "ALTER TABLE exams ADD COLUMN IF NOT EXISTS teacher_id uuid",
    "ALTER TABLE exams ADD COLUMN IF NOT EXISTS section_id uuid",
    "ALTER TABLE exams ADD COLUMN IF NOT EXISTS class_id uuid",
    "CREATE INDEX IF NOT EXISTS ix_exams_teacher_id ON exams (teacher_id)",
    "CREATE INDEX IF NOT EXISTS ix_exams_section_id ON exams (section_id)",
]

_DOWNGRADE = [
    "DROP INDEX IF EXISTS ix_exams_section_id",
    "DROP INDEX IF EXISTS ix_exams_teacher_id",
    "ALTER TABLE exams DROP COLUMN IF EXISTS class_id",
    "ALTER TABLE exams DROP COLUMN IF EXISTS section_id",
    "ALTER TABLE exams DROP COLUMN IF EXISTS teacher_id",
]


def upgrade() -> None:
    for stmt in _UPGRADE:
        op.execute(stmt)


def downgrade() -> None:
    for stmt in _DOWNGRADE:
        op.execute(stmt)
