"""Tablets belong to a child; tablets waiting to be claimed by a parent.

- tablets.student_id: the child who uses the tablet (one tablet, one child).
- tablet_pairings: a tablet that showed its pairing QR and waits for a parent to
  scan it. It belongs to no school yet, so it is not under the tenant policy; it
  holds no personal data (a code hash, the tablet's own token hash, its model) and
  lives 15 minutes. Claiming it creates the tablets row and deletes it.

Revision ID: 0002_tablet_pairing
Revises: 0001_tablet_core
Create Date: 2026-11-26
"""

from alembic import op

revision = "0002_tablet_pairing"
down_revision = "0001_tablet_core"
branch_labels = None
depends_on = None

DDL = [
    "ALTER TABLE tablets ADD COLUMN student_id uuid",
    "CREATE INDEX ix_tablets_student_id ON tablets (student_id)",
    """
    CREATE TABLE tablet_pairings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code_hash varchar(64) NOT NULL UNIQUE,
        token_hash varchar(64) NOT NULL UNIQUE,
        model varchar(120),
        serial varchar(120),
        android_version varchar(32),
        launcher_version varchar(32),
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX ix_tablet_pairings_expires_at ON tablet_pairings (expires_at)",
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS tablet_pairings")
    op.execute("DROP INDEX IF EXISTS ix_tablets_student_id")
    op.execute("ALTER TABLE tablets DROP COLUMN IF EXISTS student_id")
