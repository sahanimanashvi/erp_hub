"""message_features — attachments, edit/delete, and each side's archive / mute / unread.

Parent BUG-062 to BUG-068. Additive only:

* ``messages.attachments``  jsonb list of {name, type, size, ref}: an image or PDF
  sent with the message; ``ref`` is what skolar_common.storage stored.
* ``messages.edited_at`` / ``messages.deleted_at``: a sender may change or take
  back a message within 15 minutes; the thread shows "edited" / "Message deleted".
* ``conversations.{archived,muted,unread}_{a,b}``: each participant's own view of
  the thread (participant_a's flags end in _a). Default false, so every existing
  thread reads exactly as before.

Revision ID: 0011_message_features
Revises: 0010_blog_subscribers
Create Date: 2026-11-16
"""
from alembic import op

revision = "0011_message_features"
down_revision = "0010_blog_subscribers"
branch_labels = None
depends_on = None

_CONV_FLAGS = ("archived_a", "archived_b", "muted_a", "muted_b", "unread_a", "unread_b")


def upgrade() -> None:
    op.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at timestamptz")
    op.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at timestamptz")
    for col in _CONV_FLAGS:
        op.execute(f"ALTER TABLE conversations ADD COLUMN IF NOT EXISTS {col} boolean NOT NULL DEFAULT false")


def downgrade() -> None:
    for col in _CONV_FLAGS:
        op.execute(f"ALTER TABLE conversations DROP COLUMN IF EXISTS {col}")
    for col in ("deleted_at", "edited_at", "attachments"):
        op.execute(f"ALTER TABLE messages DROP COLUMN IF EXISTS {col}")
