"""scheduled_reports — the columns a scheduler needs to actually run them.

``scheduled_reports`` has existed since 0001 and the API has always written
``next_run_at`` on create and update. Nothing ever read it: no worker, no cron,
no task. Saving a schedule stored a row, told the user "Report scheduled" and
showed a next-run time that passed in silence — the report was never generated
and no recipient was ever mailed.

Making it real needs three things the table did not hold:

* ``created_by_role`` — the runner regenerates the report as the person who
  scheduled it, minting a token with their role so RLS and permissions are
  enforced downstream exactly as for a live request. ``created_by`` alone is not
  enough to scope the run.
* ``last_run_at`` / ``last_status`` / ``last_error`` — a schedule that fails
  every time otherwise looks identical to one that works, because the only thing
  on screen is a next_run_at that keeps sliding forward.

Existing rows get NULL: they have never run, which is exactly what NULL says.

Revision ID: 0004_schedule_runs
Revises: 0003_event_log
Create Date: 2026-08-24
"""
import sqlalchemy as sa
from alembic import op

revision = "0004_schedule_runs"
down_revision = "0003_event_log"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scheduled_reports", sa.Column("created_by_role", sa.String(32), nullable=True))
    op.add_column("scheduled_reports", sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("scheduled_reports", sa.Column("last_status", sa.String(16), nullable=True))
    op.add_column("scheduled_reports", sa.Column("last_error", sa.Text(), nullable=True))
    # The runner claims due rows with this every tick.
    op.create_index(
        "ix_scheduled_reports_due", "scheduled_reports", ["status", "next_run_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_scheduled_reports_due", table_name="scheduled_reports")
    op.drop_column("scheduled_reports", "last_error")
    op.drop_column("scheduled_reports", "last_status")
    op.drop_column("scheduled_reports", "last_run_at")
    op.drop_column("scheduled_reports", "created_by_role")
