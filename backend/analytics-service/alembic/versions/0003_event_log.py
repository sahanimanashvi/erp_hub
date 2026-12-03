"""event_log — an append-only record of everything that touched a learner.

The AI Opportunity Review (§11) requires that "a person signs off on anything
that affects a student's record — no exceptions". That is unenforceable today
because nothing records *who* changed a record: `activity_logs` exists but is
only written on school creation, and the event bus already carries `actor_id`
on every domain event and then discards it once the consumer has folded it into
`student_profiles`.

This persists the stream. Three things fall out of it:

* accountability — who recorded this mark, and when (§11)
* explainability — the evidence behind a risk flag, rather than just a score (§7)
* replay — `student_profiles` is a derived projection; with the log it can be
  rebuilt, which is what `scripts/backfill_student_profiles.py` had to
  reconstruct from source tables instead.

Append-only by convention: the service only ever INSERTs. No UPDATE/DELETE path
exists in code, so the log is not a place where history can be quietly rewritten.

Revision ID: 0003_event_log
Revises: 0002_student_profiles_rls
Create Date: 2026-07-21
"""
from alembic import op

revision = "0003_event_log"
down_revision = "0002_student_profiles_rls"
branch_labels = None
depends_on = None

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS event_log (
        id          varchar PRIMARY KEY,
        school_id   uuid NOT NULL,
        type        varchar(64) NOT NULL,
        student_id  varchar,
        actor_id    varchar,
        ts          timestamptz NOT NULL,
        payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
        recorded_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    # The two reads this table exists to serve: one learner's history, and a
    # school's recent activity.
    "CREATE INDEX IF NOT EXISTS ix_event_log_student ON event_log (school_id, student_id, ts DESC)",
    "CREATE INDEX IF NOT EXISTS ix_event_log_school_ts ON event_log (school_id, ts DESC)",
    "ALTER TABLE event_log ENABLE ROW LEVEL SECURITY",
    "ALTER TABLE event_log FORCE ROW LEVEL SECURITY",
    "DROP POLICY IF EXISTS tenant_isolation ON event_log",
    """
    CREATE POLICY tenant_isolation ON event_log
    USING (
        school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        OR current_setting('app.bypass_rls', true) = 'on'
    )
    WITH CHECK (
        school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
        OR current_setting('app.bypass_rls', true) = 'on'
    )
    """,
]


def upgrade() -> None:
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON event_log")
    op.execute("DROP TABLE IF EXISTS event_log")
