"""student_ratings — a teacher's assessment of a child beyond their marks.

Marks say what a student scored; they say nothing about how they play, take part,
or conduct themselves. The Discipline & Behaviour screens existed but wrote to the
generic records store, so nothing a teacher observed reached the child's family or
their report.

One row per (teacher, student, category, term): a 1-5 rating and an optional
remark. Kept separate from `exam_marks` on purpose — an opinion recorded by a
named teacher is a different kind of fact from a mark out of fifty, and merging
them would let one be mistaken for the other.

Revision ID: 0036_student_ratings
Revises: 0035_transport_tracking
Create Date: 2026-08-18
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0036_student_ratings"
down_revision = "0035_transport_tracking"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "student_ratings",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("student_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True),
        # The staff record that rated, plus their name at the time: a rating is an
        # attributed judgement and must still read correctly after staff move on.
        sa.Column("rated_by", postgresql.UUID(as_uuid=True), index=True),
        sa.Column("rated_by_name", sa.String(128)),
        sa.Column("category", sa.String(24), nullable=False),
        sa.Column("rating", sa.Integer(), nullable=False),
        sa.Column("term", sa.String(32)),
        sa.Column("remark", sa.String(500)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint("rating >= 1 AND rating <= 5", name="ck_student_rating_range"),
        sa.UniqueConstraint("student_id", "rated_by", "category", "term", name="uq_student_rating_once"),
    )
    op.execute("SELECT tenant_rls_policy('student_ratings')")


def downgrade() -> None:
    op.drop_table("student_ratings")
