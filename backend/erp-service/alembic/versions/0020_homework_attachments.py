"""Add homework_tasks.last_submission_date and .attachments.

Two columns the teacher Assignments flow relies on but that were added live
against the running database and never captured as a revision:

1. ``last_submission_date`` (Date) — the final cutoff after the due date, up to
   which late submissions are accepted. Surfaced to students as "Submit by".
2. ``attachments`` (JSONB, default ``[]``) — teacher-attached PDFs/images stored
   as ``[{name, type, url}]`` where ``url`` is a self-contained data: URL, so no
   object store is required.

Uses ``ADD COLUMN IF NOT EXISTS`` so re-applying on a database that already got
the columns manually is a safe no-op.

Revision ID: 0020_homework_attachments
Revises: 0019_ptm_meetings
Create Date: 2026-08-06

Renamed from the original 36-char id ``0019_homework_submission_attachments``,
which exceeded ``alembic_version_erp.version_num`` VARCHAR(32) and so could never
be stamped — the DB stayed pinned to 0019_ptm_meetings and every migration
errored. The id is now ≤32 chars (repo convention) and chained after
0019_ptm_meetings so the history is a single linear head.
"""
from alembic import op

revision = "0020_homework_attachments"
down_revision = "0019_ptm_meetings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE homework_tasks ADD COLUMN IF NOT EXISTS last_submission_date date")
    op.execute(
        "ALTER TABLE homework_tasks "
        "ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE homework_tasks DROP COLUMN IF EXISTS attachments")
    op.execute("ALTER TABLE homework_tasks DROP COLUMN IF EXISTS last_submission_date")
