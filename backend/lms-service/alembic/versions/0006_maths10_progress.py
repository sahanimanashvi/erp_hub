"""Skolar Maths 10 progress: one record per student.

Skolar Maths 10 (the NCERT Class 10 maths book at /maths-10/) keeps a
student's progress in the browser. Signed in with their school account, the app
sends the whole record here (PUT /api/maths10/progress/me) so it follows them to
another device and their teacher can see it.

One row per student, ``(school_id, student_id)`` unique. ``version`` guards the
write: the app sends the version it last saw and a stale one is refused, so two
devices never overwrite each other's work (the app merges and sends again).
``digest`` holds what staff read, worked out from ``state`` on each write.

Tenant-scoped with the same RLS policy as every LMS table. No data is written.

Revision ID: 0006_maths10_progress
Revises: 0005_kids_attempts
Create Date: 2026-11-20
"""

from alembic import op

revision = "0006_maths10_progress"
down_revision = "0005_kids_attempts"
branch_labels = None
depends_on = None

# One statement per execute — asyncpg prepares each and refuses a multi-command
# string. See 0003_exam_scope.
_UPGRADE = [
    """
    CREATE TABLE IF NOT EXISTS maths10_progress (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL,
        version integer NOT NULL DEFAULT 1,
        state jsonb NOT NULL,
        digest jsonb NOT NULL,
        size_bytes integer NOT NULL,
        client_updated_at bigint NOT NULL DEFAULT 0,
        last_active_at timestamptz,
        app_version varchar(32),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_maths10_progress_student UNIQUE (school_id, student_id),
        CONSTRAINT ck_maths10_progress_version CHECK (version >= 1),
        CONSTRAINT ck_maths10_progress_size CHECK (size_bytes >= 0 AND size_bytes <= 1048576)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_maths10_progress_school_id ON maths10_progress (school_id)",
    # tenant_rls_policy() is defined by 0001 and is idempotent.
    "SELECT tenant_rls_policy('maths10_progress')",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON maths10_progress TO skolar_app",
]


def upgrade() -> None:
    for stmt in _UPGRADE:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS maths10_progress CASCADE")
