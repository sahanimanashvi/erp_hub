"""The website's HTML page and stylesheet columns, which the code already reads.

``SitePage.html`` / ``published_html`` and ``SiteSettings.custom_css`` /
``custom_js`` (and their published copies) are in the models and in every
query the website editor and the public site make, but the migration that adds
them was parked in ``alembic/_parked/0039_site_html_pages.py`` (2d2a4cbd) and
never run. On a database migrated only by alembic every website-pages and
site-settings request failed with "column site_pages.html does not exist".

``IF NOT EXISTS`` because a server may have had them added by hand: this
brings every database to the same shape without failing on one that already
has it. The parked file's reasoning (pages hold written HTML; blocks stay as
the fallback) still applies; it is kept where it is for that history.

Revision ID: 0079_site_html_columns
Revises: 0078_college_naac
"""
from __future__ import annotations

from alembic import op

revision = "0079_site_html_columns"
down_revision = "0078_college_naac"
branch_labels = None
depends_on = None

_COLUMNS = (
    ("site_pages", "html"),
    ("site_pages", "published_html"),
    ("site_settings", "custom_css"),
    ("site_settings", "published_custom_css"),
    ("site_settings", "custom_js"),
    ("site_settings", "published_custom_js"),
)


def upgrade() -> None:
    for table, column in _COLUMNS:
        op.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} TEXT")


def downgrade() -> None:
    for table, column in reversed(_COLUMNS):
        op.execute(f"ALTER TABLE {table} DROP COLUMN IF EXISTS {column}")
