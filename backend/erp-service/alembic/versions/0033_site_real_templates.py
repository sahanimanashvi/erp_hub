"""Point site_settings at the real template catalogue.

0032 shipped with a placeholder catalogue (classic / modern / vibrant / heritage)
written to prove the plumbing. The real templates — transcribed from the
designer's annotated HTML in web-templates/ — use different keys, and 'classic'
and 'vibrant' no longer exist at all.

Any school still on a retired key would fall back to the default template at
render time (resolveTemplate does not throw), so nothing breaks — but the
editor's gallery would show nothing selected, which reads as "my choice was
lost". Re-point them explicitly instead:

    classic -> heritage   (the closest in intent: crest, notice board, formal)
    vibrant -> earlyyears (bright, rounded, written for young children)

'modern' and 'heritage' keep their keys and their meaning, so those rows are
already correct and are left alone.

Revision ID: 0033_site_real_templates
Revises: 0032_school_site_cms
Create Date: 2026-08-17
"""
from alembic import op

revision = "0033_site_real_templates"
down_revision = "0032_school_site_cms"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE site_settings SET template_key = 'heritage' WHERE template_key = 'classic'")
    op.execute("UPDATE site_settings SET template_key = 'earlyyears' WHERE template_key = 'vibrant'")
    op.execute("ALTER TABLE site_settings ALTER COLUMN template_key SET DEFAULT 'heritage'")


def downgrade() -> None:
    op.execute("ALTER TABLE site_settings ALTER COLUMN template_key SET DEFAULT 'classic'")
    op.execute("UPDATE site_settings SET template_key = 'classic' WHERE template_key = 'heritage'")
    op.execute("UPDATE site_settings SET template_key = 'classic' WHERE template_key = 'earlyyears'")
