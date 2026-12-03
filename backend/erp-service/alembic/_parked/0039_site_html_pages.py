"""Pages hold written HTML, not a list of blocks.

The CMS was built around a block catalogue: a page was an ordered list of
``{type, content}`` and one of six React templates drew it. That is a good
design for a school starting from nothing, and the wrong one for a school
arriving with a website already. A real school site has a fee table with merged
header rows, a bilingual masthead, a results ticker, an alumni wall — shapes no
finite catalogue contains. Rebuilding such a site out of blocks produces
something recognisably *less* than what the school had, which is the one outcome
a migration cannot have.

So a page now stores the thing itself: a complete HTML document, written for
that page. The site's shared styling lives once in ``site_settings.custom_css``
and every page links it, so the pages stay small and one edit restyles all of
them.

Nothing is dropped here. ``sections`` and ``published_sections`` stay exactly as
they are, holding whatever the block editor last saved. A page with HTML renders
its HTML; a page without falls back to its blocks. That keeps every site built
before today working while the new path takes over, and makes this migration
reversible in the only sense that matters — no data to lose on the way back.

Revision ID: 0039_site_html_pages
Revises: 0038_merge_site_cms
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0039_site_html_pages"
down_revision = "0038_merge_site_cms"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Text, not String: these hold whole documents. A page of a school site runs
    # to tens of kilobytes and there is no length worth guessing at.
    op.add_column("site_pages", sa.Column("html", sa.Text(), nullable=True))
    op.add_column("site_pages", sa.Column("published_html", sa.Text(), nullable=True))

    # The stylesheet every page links. Kept beside the theme rather than inside
    # it: `theme` is a small JSON bag of colour choices the editor writes, and
    # burying a 40 KB stylesheet in it would make every settings read carry the
    # whole site's CSS.
    op.add_column("site_settings", sa.Column("custom_css", sa.Text(), nullable=True))
    op.add_column(
        "site_settings", sa.Column("published_custom_css", sa.Text(), nullable=True)
    )
    op.add_column("site_settings", sa.Column("custom_js", sa.Text(), nullable=True))
    op.add_column(
        "site_settings", sa.Column("published_custom_js", sa.Text(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("site_settings", "published_custom_js")
    op.drop_column("site_settings", "custom_js")
    op.drop_column("site_settings", "published_custom_css")
    op.drop_column("site_settings", "custom_css")
    op.drop_column("site_pages", "published_html")
    op.drop_column("site_pages", "html")
