"""teacher_feedback — parent/student feedback about a teacher.

The platform advertises Online Teacher Feedback, but nothing backed it: no
table, no endpoints, and the portal page was a stub. This adds the store.

Tenant-isolated like every other comm table, reusing the `tenant_rls_policy`
helper 0001 already installed in this service.

Deliberately narrow: a 1-5 rating, a category, an optional comment, and a review
state. Feedback about a named person is sensitive, so nothing here is
auto-published — `status` moves new -> reviewed | dismissed by a human, and the
reviewer is recorded.

Revision ID: 0002_teacher_feedback
Revises: 0001_comm_core
Create Date: 2026-07-23
"""
from alembic import op

revision = "0002_teacher_feedback"
down_revision = "0001_comm_core"
branch_labels = None
depends_on = None

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS teacher_feedback (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id      uuid NOT NULL,
        teacher_id     uuid NOT NULL,
        submitted_by   uuid,
        submitter_role varchar(16) NOT NULL DEFAULT 'parent',
        rating         integer NOT NULL,
        category       varchar(32) NOT NULL DEFAULT 'general',
        comment        text,
        status         varchar(12) NOT NULL DEFAULT 'new',
        reviewed_by    uuid,
        reviewed_at    timestamptz,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now()
    )
    """,
    # A rating outside 1-5 is meaningless, and averages built on it would be
    # silently wrong — so the database refuses it rather than trusting callers.
    """
    ALTER TABLE teacher_feedback DROP CONSTRAINT IF EXISTS ck_teacher_feedback_rating
    """,
    """
    ALTER TABLE teacher_feedback ADD CONSTRAINT ck_teacher_feedback_rating
        CHECK (rating BETWEEN 1 AND 5)
    """,
    # The two reads: everything for one teacher, and the school's pending queue.
    "CREATE INDEX IF NOT EXISTS ix_teacher_feedback_teacher ON teacher_feedback (school_id, teacher_id)",
    "CREATE INDEX IF NOT EXISTS ix_teacher_feedback_status ON teacher_feedback (school_id, status, created_at DESC)",
    "SELECT tenant_rls_policy('teacher_feedback')",
]


def upgrade() -> None:
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON teacher_feedback")
    op.execute("DROP TABLE IF EXISTS teacher_feedback")
