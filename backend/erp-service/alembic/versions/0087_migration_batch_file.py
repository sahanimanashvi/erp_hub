"""Bulk Import keeps the file that was uploaded.

A batch kept only its file name and the rows read out of it, so once an import
had run nobody could go back to the sheet itself - to check what a row said, or
to send it back to whoever filled it in. ``file_ref`` is what
``skolar_common.storage`` returns for it (the base64 itself with the default
``local`` provider, else a disk or bucket reference), with its type and size.

Additive and nullable: a batch uploaded before this reads as "no file kept".

Revision ID: 0087_migration_batch_file
Revises: 0086_hostel_flow
Create Date: 2026-11-28
"""
from alembic import op

revision = "0087_migration_batch_file"
down_revision = "0086_hostel_flow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE migration_batches ADD COLUMN IF NOT EXISTS file_ref text")
    op.execute("ALTER TABLE migration_batches ADD COLUMN IF NOT EXISTS file_type varchar(128)")
    op.execute("ALTER TABLE migration_batches ADD COLUMN IF NOT EXISTS file_size integer")


def downgrade() -> None:
    op.execute("ALTER TABLE migration_batches DROP COLUMN IF EXISTS file_size")
    op.execute("ALTER TABLE migration_batches DROP COLUMN IF EXISTS file_type")
    op.execute("ALTER TABLE migration_batches DROP COLUMN IF EXISTS file_ref")
