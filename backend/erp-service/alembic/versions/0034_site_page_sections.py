"""Ordered, typed sections on a site page.

Until now a page was a heading plus a body, and the *shape* of a page came
entirely from its template. That makes every school's About page identical and
gives a principal no way to put a fee table on one page and a photo carousel on
another.

``sections`` is an ordered list of ``{id, type, content, visible}``. Order is the
array's own order — no sort_order column — because reordering is the common
operation and a whole-array write is one statement, where per-row positions need
a renumbering pass and can wedge halfway.

Stored as JSONB on the page rather than its own table: a section is only ever
read, written and reordered as part of its page, never queried across pages, so a
child table would buy joins nobody performs and cost a transaction per drag.

An empty array is meaningful — it means "this page has no sections of its own",
and the renderer falls back to the template's designed layout. That is why the
default is '[]' and not NULL.

Revision ID: 0034_site_page_sections
Revises: 0033_site_real_templates
Create Date: 2026-08-17
"""
from alembic import op

revision = "0034_site_page_sections"
down_revision = "0033_site_real_templates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE site_pages
            ADD COLUMN IF NOT EXISTS sections           jsonb NOT NULL DEFAULT '[]',
            ADD COLUMN IF NOT EXISTS published_sections jsonb
        """
    )
    # published_sections mirrors published_content: publishing copies the draft
    # across, so editing a page's layout never moves the live site until asked.
    op.execute(
        """
        UPDATE site_pages
           SET published_sections = '[]'
         WHERE published_sections IS NULL AND status = 'published'
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER TABLE site_pages
            DROP COLUMN IF EXISTS sections,
            DROP COLUMN IF EXISTS published_sections
        """
    )
