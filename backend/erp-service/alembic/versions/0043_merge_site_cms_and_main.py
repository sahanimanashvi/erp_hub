"""Join the website CMS line back to the main line again.

0038_merge_site_cms joined the CMS chain to 0037_student_leave, but the main
line had already been merged separately (0038_merge_heads, off 0037_student_leave
and 0037_online_classes) and carried on from there: AI grading, the zero-based
timetable day, published exam schedules and audit_events RLS. That left two
heads — 0038_merge_site_cms and 0042_audit_events_rls — and `alembic upgrade
head` refuses to run at all with more than one, so entrypoint.sh would stop
erp-service from starting.

This revision only joins the two chains. It has no schema of its own: the CMS
migrations create site_* tables that nothing on the other line touches.

Revision ID: 0043_merge_site_cms_and_main
Revises: 0038_merge_site_cms, 0042_audit_events_rls
Create Date: 2026-09-16
"""

revision = "0043_merge_site_cms_and_main"
down_revision = ("0038_merge_site_cms", "0042_audit_events_rls")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """No-op: a merge point, not a schema change."""


def downgrade() -> None:
    """No-op: splits back into the two heads it joined."""
