"""Record that a student was absent for a paper, rather than losing the fact.

``exam_results.marks_obtained`` is NOT NULL, so the gradebook had nowhere to put
"sat nothing". A missed paper could only be left blank, and a blank row is
skipped on save — so an absence and a mark nobody had got round to entering were
stored identically, which is to say not at all. The teacher had no way to say
which, and the student's record could not tell them apart either.

``is_absent`` carries the fact; ``marks_obtained`` becomes nullable so an
absence does not have to be written as a zero. A zero is a score, and scoring a
child nothing for a paper they never sat is a different statement about them.

Existing rows are unaffected: every one has a mark, and NOT NULL relaxing to
NULL requires no rewrite.

Revision ID: 0004_result_absent
Revises: 0003_exam_scope
Create Date: 2026-09-09
"""

from alembic import op

revision = "0004_result_absent"
down_revision = "0003_exam_scope"
branch_labels = None
depends_on = None

# One statement per execute — asyncpg prepares each and refuses a multi-command
# string. See 0003_exam_scope.
_UPGRADE = [
    "ALTER TABLE exam_results ADD COLUMN IF NOT EXISTS is_absent boolean NOT NULL DEFAULT false",
    "ALTER TABLE exam_results ALTER COLUMN marks_obtained DROP NOT NULL",
]

_DOWNGRADE = [
    # An absence has no mark to fall back to, so it becomes a zero on the way
    # down. Lossy, and deliberately so: the column it would need is the one
    # being dropped.
    "UPDATE exam_results SET marks_obtained = 0 WHERE marks_obtained IS NULL",
    "ALTER TABLE exam_results ALTER COLUMN marks_obtained SET NOT NULL",
    "ALTER TABLE exam_results DROP COLUMN IF EXISTS is_absent",
]


def upgrade() -> None:
    for stmt in _UPGRADE:
        op.execute(stmt)


def downgrade() -> None:
    for stmt in _DOWNGRADE:
        op.execute(stmt)
