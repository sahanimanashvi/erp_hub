"""Human sign-off on AI output before it reaches a student's record.

The AI Opportunity Review, §11:

    A person signs off on anything that affects a student's record — no
    exceptions.

and §3, on auto-grading:

    the teacher approves every grade. Nothing should reach a student's record
    without a person signing off.

Until now AI reports were generated and persisted in one step, immediately
readable as though a teacher had written them. Nothing recorded that a human had
ever looked. That rule existed only in a document.

Reports now start as ``draft`` and stay there until a named person approves them.
The default is deliberately the safe one: a generation path that forgets to ask
for approval produces a draft nobody can mistake for endorsed output, rather than
silently publishing.

Existing rows are backfilled to 'draft' rather than 'approved': nobody actually
signed off on them, and recording otherwise would be a false attestation on a
child's record — exactly what this migration exists to prevent.

Revision ID: 0003_report_signoff
Revises: 0002_ai_usage
Create Date: 2026-07-21
"""
from alembic import op

revision = "0003_report_signoff"
down_revision = "0002_ai_usage"
branch_labels = None
depends_on = None

STATEMENTS = [
    "ALTER TABLE ai_reports ADD COLUMN IF NOT EXISTS status varchar(16) NOT NULL DEFAULT 'draft'",
    "ALTER TABLE ai_reports ADD COLUMN IF NOT EXISTS approved_by uuid",
    "ALTER TABLE ai_reports ADD COLUMN IF NOT EXISTS approved_at timestamptz",
    # An approved row must name who approved it and when — the attestation is the
    # point, so the database refuses a half-recorded one.
    """
    ALTER TABLE ai_reports DROP CONSTRAINT IF EXISTS ck_ai_reports_signoff
    """,
    """
    ALTER TABLE ai_reports ADD CONSTRAINT ck_ai_reports_signoff CHECK (
        status <> 'approved'
        OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_ai_reports_status ON ai_reports (school_id, status)",
]


def upgrade() -> None:
    for stmt in STATEMENTS:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("ALTER TABLE ai_reports DROP CONSTRAINT IF EXISTS ck_ai_reports_signoff")
    op.execute("DROP INDEX IF EXISTS ix_ai_reports_status")
    op.execute("ALTER TABLE ai_reports DROP COLUMN IF EXISTS approved_at")
    op.execute("ALTER TABLE ai_reports DROP COLUMN IF EXISTS approved_by")
    op.execute("ALTER TABLE ai_reports DROP COLUMN IF EXISTS status")
