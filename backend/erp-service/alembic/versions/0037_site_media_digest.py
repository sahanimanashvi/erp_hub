"""Index the digest of site_media.storage_key, not the value.

``0032`` put a unique index on ``(school_id, storage_key)`` so the same object
could not be catalogued twice for a school. That was sound while the column held
a bucket key. ``0036`` widened it to Text because the default local storage
backend returns the base64 payload instead — and a btree entry caps at 8191
bytes, so the first real photograph uploaded on any deployment without a bucket
failed with ``index row requires 1039000 bytes``.

The intent survives, the index moves to ``md5(storage_key)``. It is a dedupe
key, not a security boundary, so md5 is the right tool: fixed width, indexable,
and it makes the constraint mean something it could not mean before — in local
mode two uploads of the *same photograph* now collide, and the route hands back
the row that already exists rather than storing the bytes twice.

Revision ID: 0037_site_media_digest
Revises: 0036_site_media_key_text
"""
from __future__ import annotations

from alembic import op

revision = "0037_site_media_digest"
down_revision = "0036_site_media_key_text"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_site_media_key")
    # Duplicates cannot exist yet — the old index forbade them and nothing has
    # been able to insert a large row — so this is safe to create as unique.
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_site_media_digest "
        "ON site_media (school_id, md5(storage_key))"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_site_media_digest")
    # Only recreatable where every row still fits a btree entry; rows stored
    # while 0036/0037 were applied may not, so this is best-effort.
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_site_media_key "
        "ON site_media (school_id, storage_key)"
    )
