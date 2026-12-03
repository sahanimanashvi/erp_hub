"""Merge the school-website CMS migrations back into the main line.

Two lines of work ran side by side off 0031_subject_details: the ERP branch
(homework content, transport tracking, student ratings, student leave) and the
school website CMS (site tables, templates, page sections, media). Merging
feat/school-website-cms brought both into one tree, which left alembic with two
heads — and `alembic upgrade head` refuses to run at all with more than one, so
deploy.sh's migration loop would stop here.

This revision only joins the two chains. It has no schema of its own: the two
branches touch disjoint tables, so there is nothing to reconcile between them.

Revision ID: 0038_merge_site_cms
Revises: 0037_student_leave, 0037_site_media_digest
Create Date: 2026-08-21
"""

revision = "0038_merge_site_cms"
down_revision = ("0037_student_leave", "0037_site_media_digest")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """No-op: a merge point, not a schema change."""


def downgrade() -> None:
    """No-op: splits back into the two heads it joined."""
