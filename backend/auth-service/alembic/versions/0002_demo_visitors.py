"""demo_visitors — who is trying the demo, and the identity their credits hang off.

The demo signs every visitor into the same seeded account, so the portal's
``user_id`` is one value shared by everybody who has ever opened the site. That
makes per-person anything impossible: four free AI credits would be four credits
for the whole internet.

A visitor now identifies themselves at the door (name + email, or Google), and
the token minted for them carries THIS row's id as its subject. ai-service meters
on that subject, so two people on the same demo login have two separate
allowances — and the table doubles as the list of who has been trying it.

Revision ID: 0002_demo_visitors
Revises: 0001_users
Create Date: 2026-09-15
"""
from alembic import op

revision = "0002_demo_visitors"
down_revision = "0001_users"
branch_labels = None
depends_on = None

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS demo_visitors (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email        varchar(320) NOT NULL,
        name         varchar(200) NOT NULL,
        phone        varchar(32),
        school_name  varchar(200),
        source       varchar(16) NOT NULL DEFAULT 'form',
        visits       integer NOT NULL DEFAULT 1,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now()
    )
    """,
    # Unique on the email, which is what makes a returning visitor the SAME
    # visitor rather than a fresh set of credits every time they come back.
    """
    CREATE UNIQUE INDEX IF NOT EXISTS uq_demo_visitors_email
    ON demo_visitors (lower(email))
    """,
    "CREATE INDEX IF NOT EXISTS ix_demo_visitors_seen ON demo_visitors (last_seen_at DESC)",
]


def upgrade() -> None:
    for stmt in STATEMENTS:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS demo_visitors")
