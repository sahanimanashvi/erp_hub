"""A certificate points at the document that was issued for it.

Master spec §22–26. The Certificates register had its own idea of what a
certificate looks like — the wording and the letterhead were built in the
browser, so a school that edited its bonafide certificate in Settings → Document
Templates saw no change on the screen that actually hands one out.

Pointing the two at each other needs one column: the issued document a
certificate was rendered as. It is nullable because a draft or a rejected request
has no document, and because every certificate already in the register predates
the builder — those get their document the first time somebody prints them.

Revision ID: 0053_certificate_documents
Revises: 0052_document_templates
Create Date: 2026-09-28
"""
from alembic import op

revision = "0053_certificate_documents"
down_revision = "0052_document_templates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE certificates ADD COLUMN IF NOT EXISTS issued_document_id uuid "
        "REFERENCES issued_documents(id) ON DELETE SET NULL"
    )
    # One certificate, one document: the register must not be able to hand out two
    # numbered copies of the same certificate because a print was clicked twice.
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_certificate_document "
        "ON certificates (issued_document_id) WHERE issued_document_id IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_certificate_document")
    op.execute("ALTER TABLE certificates DROP COLUMN IF EXISTS issued_document_id")
