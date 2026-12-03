"""A student's own documents: birth certificate, transfer certificate, Aadhaar, photos,
medical forms, mark sheets, each uploaded on its own, checked by the office, and kept.

  student_documents   one file for one student: its type and title, the stored file
                      (through the storage seam, so it can live on disk or S3), who
                      uploaded it, whether the office has verified or rejected it,
                      and when it runs out (a passport, a medical certificate)

The documents attached on the admission form stay in students.profile and are shown
alongside, unchanged.

Revision ID: 0064_student_docs
Revises: 0063_hostel
Create Date: 2026-10-13
"""
from alembic import op

revision = "0064_student_docs"
down_revision = "0063_hostel"
branch_labels = None
depends_on = None

DDL = """
CREATE TABLE IF NOT EXISTS student_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    doc_type varchar(40) NOT NULL,
    title varchar(200) NOT NULL,
    file_name varchar(255) NOT NULL,
    content_type varchar(120) NOT NULL,
    size_bytes integer NOT NULL DEFAULT 0,
    file_ref text NOT NULL,
    status varchar(12) NOT NULL DEFAULT 'pending',
    note text,
    expires_on date,
    uploaded_by uuid,
    verified_by uuid,
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_student_doc_status CHECK (status IN ('pending','verified','rejected','archived'))
)
"""


def upgrade() -> None:
    op.execute(DDL)
    op.execute("SELECT tenant_rls_policy('student_documents')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_student_documents_student ON student_documents (school_id, student_id, status)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_student_documents_type ON student_documents (school_id, doc_type) WHERE status <> 'archived'")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS student_documents CASCADE")
