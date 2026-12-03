"""Documents attached to a student record (healthcare, medical room).

A healthcare entry — a vaccination, an allergy, a checkup — usually comes with a
paper: the doctor's certificate, the vaccination card, a lab report. The record had
nowhere to keep it.

The file itself is stored as one of the student's documents (``student_documents``,
kind "medical"), so it is also on the student's Document Files and is opened,
verified and archived there as any other. This column lists which of those documents
belong to the entry: ``[{"document_id", "file_name", "content_type"}]``.

Additive, with a default: every existing row reads as having no attachments.

Revision ID: 0084_student_record_attachments
Revises: 0083_subject_content_subject
Create Date: 2026-11-16
"""
from alembic import op

revision = "0084_student_record_attachments"
down_revision = "0083_subject_content_subject"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE student_records ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE student_records DROP COLUMN IF EXISTS attachments")
