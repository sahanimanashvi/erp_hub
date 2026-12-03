"""Scope knowledge documents to the teacher note they came from.

A teacher's note is uploaded in the ERP against a class section and subject.
Its extracted text lands here so the AI tools can ground on it; these columns
say which note, class and subject it belongs to, so a quiz for Class 7 Science
retrieves Class 7 Science notes rather than the whole school's corpus, and so
deleting the note deletes its text.

Plain UUIDs: the ERP owns course_materials, sections and subjects (no cross-
service FK). Additive and idempotent.

Revision ID: 0005_document_scope
Revises: 0004_ai_chat_trial
Create Date: 2026-09-21
"""
from alembic import op

revision = "0005_document_scope"
down_revision = "0004_ai_chat_trial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for col in ("material_id", "section_id", "subject_id"):
        op.execute(f"ALTER TABLE ai_documents ADD COLUMN IF NOT EXISTS {col} uuid")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ai_documents_material_id ON ai_documents (material_id)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_ai_documents_section_subject "
        "ON ai_documents (section_id, subject_id)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_ai_documents_section_subject")
    op.execute("DROP INDEX IF EXISTS ix_ai_documents_material_id")
    for col in ("subject_id", "section_id", "material_id"):
        op.execute(f"ALTER TABLE ai_documents DROP COLUMN IF EXISTS {col}")
