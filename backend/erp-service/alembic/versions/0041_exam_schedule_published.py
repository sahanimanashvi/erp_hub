"""Add erp_exams.schedule_published_at — the datesheet's own publish state.

An exam's datesheet used to reach students and parents the moment the office
saved it: ``/api/erp/exams/mine`` and the guardian's child-exams read listed
every enabled exam, so a half-built sheet was already on the family's phone.
The "Publish Exam Schedule" screen existed in the menu but had nothing to set.

``result_status`` cannot carry this — it gates the marks, which are released
weeks after the dates are. So the schedule gets its own timestamp: NULL means
the datesheet is still the office's draft, a value means it has been released
and when. Student- and parent-facing reads show an exam only once its schedule
is out (or its results are, which implies it).

Every exam that already exists is stamped as published, because every one of
them was visible before this column existed — this changes nothing a family
can currently see. Only exams created from here on start as drafts.

Revision ID: 0041_exam_schedule_published
Revises: 0040_tt_day_zero_based
Create Date: 2026-09-15
"""
import sqlalchemy as sa
from alembic import op

revision = "0041_exam_schedule_published"
down_revision = "0040_tt_day_zero_based"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "erp_exams",
        sa.Column("schedule_published_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Grandfather every existing exam: it was already visible to families.
    # The migration runs as the app role, and erp_exams carries the tenant RLS
    # policy (0001_erp_core) — without the bypass the UPDATE matches no rows
    # and every existing exam silently disappears from the student and parent
    # portals. SET LOCAL lasts for this migration's transaction only.
    op.execute("SET LOCAL app.bypass_rls = 'on'")
    op.execute(
        "UPDATE erp_exams SET schedule_published_at = COALESCE(published_at, created_at, now()) "
        "WHERE schedule_published_at IS NULL"
    )


def downgrade() -> None:
    op.drop_column("erp_exams", "schedule_published_at")
