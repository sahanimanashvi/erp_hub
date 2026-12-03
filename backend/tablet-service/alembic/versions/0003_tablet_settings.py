"""A parent's screen-time settings for a tablet, and today's usage the tablet reports.

- tablets.settings: daily_min, bed_on, bed_from, bed_to (minutes after midnight),
  paused (bool), paused_until (ISO time, null = until resumed), bonus_date, bonus_min.
- tablets.used_today_min / used_date: minutes the tablet counted on its own date.

Revision ID: 0003_tablet_settings
Revises: 0002_tablet_pairing
Create Date: 2026-11-26
"""

from alembic import op

revision = "0003_tablet_settings"
down_revision = "0002_tablet_pairing"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE tablets ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'::jsonb")
    op.execute("ALTER TABLE tablets ADD COLUMN used_today_min integer")
    op.execute("ALTER TABLE tablets ADD COLUMN used_date date")


def downgrade() -> None:
    for col in ("used_date", "used_today_min", "settings"):
        op.execute(f"ALTER TABLE tablets DROP COLUMN IF EXISTS {col}")
