"""message_safety — block a person in Messages, and report a message to the principal.

Apple's App Review guideline 1.2 asks an app where people message each other
for a way to report offensive content and to block abusive users, with the
reports acted on. Additive only:

* ``conversations.blocked_{a,b}``: participant_a (or _b) has blocked the other
  person. While either is set, neither side can send in the thread; the history
  stays readable. Default false, so every existing thread reads as before.
* ``message_reports``: one row per report. ``evidence`` is a copy of the reported
  message(s) taken when the report is made, so editing or deleting a message
  afterwards cannot take it out of the principal's view. ``status`` moves
  open -> reviewed | dismissed by a person, who is recorded.

Tenant-isolated with the ``tenant_rls_policy`` helper 0001 installed.

Revision ID: 0013_message_safety
Revises: 0012_portal_visitors_blog_exits
Create Date: 2026-12-03
"""
from alembic import op

revision = "0013_message_safety"
down_revision = "0012_portal_visitors_blog_exits"
branch_labels = None
depends_on = None

STATEMENTS = [
    "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS blocked_a boolean NOT NULL DEFAULT false",
    "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS blocked_b boolean NOT NULL DEFAULT false",
    """
    CREATE TABLE IF NOT EXISTS message_reports (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id        uuid NOT NULL,
        conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        message_id       uuid,
        reporter_id      uuid NOT NULL,
        reported_user_id uuid NOT NULL,
        reason           varchar(24) NOT NULL,
        note             text,
        evidence         jsonb NOT NULL DEFAULT '[]'::jsonb,
        status           varchar(12) NOT NULL DEFAULT 'open',
        resolution_note  text,
        resolved_by      uuid,
        resolved_at      timestamptz,
        created_at       timestamptz NOT NULL DEFAULT now(),
        updated_at       timestamptz NOT NULL DEFAULT now()
    )
    """,
    # The principal's queue, newest first, and "has this person been reported before".
    "CREATE INDEX IF NOT EXISTS ix_message_reports_status ON message_reports (school_id, status, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS ix_message_reports_reported ON message_reports (school_id, reported_user_id)",
    "SELECT tenant_rls_policy('message_reports')",
]


def upgrade() -> None:
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON message_reports")
    op.execute("DROP TABLE IF EXISTS message_reports")
    op.execute("ALTER TABLE conversations DROP COLUMN IF EXISTS blocked_b")
    op.execute("ALTER TABLE conversations DROP COLUMN IF EXISTS blocked_a")
