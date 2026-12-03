"""Widen site_media.storage_key so a local-mode upload fits.

``skolar_common.storage`` has two backends behind one call. With
``STORAGE_PROVIDER=s3`` a stored reference is an https URL — comfortably inside
``String(512)``. The default ``local`` backend returns the base64 payload
unchanged, and a single photograph is hundreds of kilobytes of it.

The column was sized for the URL case only, so the media library would have
worked in production and failed on every developer machine — and on any
deployment that had not been given a bucket yet. ``Text`` fits both.

Revision ID: 0036_site_media_key_text
Revises: 0035_hero_as_block
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0036_site_media_key_text"
down_revision = "0035_hero_as_block"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "site_media", "storage_key",
        existing_type=sa.String(512), type_=sa.Text(), existing_nullable=False,
    )


def downgrade() -> None:
    # Anything stored while this revision was applied may be far longer than 512
    # characters, so truncate rather than fail the downgrade outright. Those rows
    # lose their bytes either way — the column cannot hold them.
    op.execute("update site_media set storage_key = left(storage_key, 512)")
    op.alter_column(
        "site_media", "storage_key",
        existing_type=sa.Text(), type_=sa.String(512), existing_nullable=False,
    )
