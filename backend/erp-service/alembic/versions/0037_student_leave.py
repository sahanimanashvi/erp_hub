"""student_leave_requests — a parent telling the school their child will be away.

The parent portal has shipped a Leave Requests screen since the beginning, with
invented pending/approved rows: there was no store behind it, and a parent who
filled it in told nobody. Staff leave (`leave_requests`) is a different thing —
it belongs to an employee and feeds payroll — so this is its own table rather
than a nullable column bolted onto that one.

Deliberately small: dates, a reason, and an approval state a member of staff
moves. Attendance is not touched; marking the register stays the teacher's act.

Revision ID: 0037_student_leave
Revises: 0036_student_ratings
Create Date: 2026-08-19
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0037_student_leave"
down_revision = "0036_student_ratings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "student_leave_requests",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("student_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True),
        # Who filed it — the guardian's user id. Kept so a parent only ever sees
        # and withdraws their own, without trusting anything the client sends.
        sa.Column("requested_by", postgresql.UUID(as_uuid=True), index=True),
        sa.Column("requested_by_name", sa.String(128)),
        sa.Column("leave_type", sa.String(16), nullable=False, server_default="sick"),
        sa.Column("from_date", sa.Date(), nullable=False),
        sa.Column("to_date", sa.Date(), nullable=False),
        sa.Column("days", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("reason", sa.String(512)),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending", index=True),
        sa.Column("decided_by", postgresql.UUID(as_uuid=True)),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint("to_date >= from_date", name="ck_student_leave_dates"),
    )
    op.execute("SELECT tenant_rls_policy('student_leave_requests')")


def downgrade() -> None:
    op.drop_table("student_leave_requests")
