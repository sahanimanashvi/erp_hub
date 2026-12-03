"""Skolar Kids progress: every finished step a signed-in student sends.

Skolar Kids (Nursery–Class 5, its own repo, served at /kids) keeps a child's
stars on the device. Once a student signs in with their school account, the app
sends each finished step here (POST /api/kids/progress/attempts) so their
teacher can see it. One row per attempt; the best per step is a query, not a
column, so replaying a step never loses the history.

``(school_id, student_id, client_id)`` is unique: ``client_id`` is made on the
device, and a batch sent twice — because the answer to the first send was lost
— lands on the constraint and is not counted twice.

Tenant-scoped with the same RLS policy as every LMS table. No data is written.

Revision ID: 0005_kids_attempts
Revises: 0004_result_absent
Create Date: 2026-10-24
"""

from alembic import op

revision = "0005_kids_attempts"
down_revision = "0004_result_absent"
branch_labels = None
depends_on = None

# One statement per execute — asyncpg prepares each and refuses a multi-command
# string. See 0003_exam_scope.
_UPGRADE = [
    """
    CREATE TABLE IF NOT EXISTS kids_attempts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL,
        client_id uuid NOT NULL,
        step_id varchar(32) NOT NULL,
        grade varchar(4) NOT NULL,
        subject varchar(4) NOT NULL,
        kind varchar(16) NOT NULL,
        score integer NOT NULL,
        max_score integer NOT NULL,
        stars integer NOT NULL,
        duration_ms integer NOT NULL,
        item integer,
        started_at timestamptz NOT NULL,
        finished_at timestamptz NOT NULL,
        app_version varchar(32) NOT NULL,
        device_id varchar(64),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_kids_attempt_client UNIQUE (school_id, student_id, client_id),
        CONSTRAINT ck_kids_attempt_stars CHECK (stars BETWEEN 1 AND 3),
        CONSTRAINT ck_kids_attempt_score CHECK (score >= 0 AND max_score >= 0 AND duration_ms >= 0)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_kids_attempts_school_id ON kids_attempts (school_id)",
    "CREATE INDEX IF NOT EXISTS ix_kids_attempts_student_step ON kids_attempts (school_id, student_id, step_id)",
    # tenant_rls_policy() is defined by 0001 and is idempotent.
    "SELECT tenant_rls_policy('kids_attempts')",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON kids_attempts TO skolar_app",
]


def upgrade() -> None:
    for stmt in _UPGRADE:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS kids_attempts CASCADE")
