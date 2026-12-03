"""Which bank subject a school-wide subject is.

0082 gave a subject its bank *offering* (cbse.10.math). That works only for a
subject that belongs to one class. A school may instead keep one subject row for
the whole school (``class_id IS NULL``) and teach it in every class — which is
how a quarter of the live subject rows are set up, and every one of them is
referenced by a teaching assignment. One offering code cannot describe that: the
code carries the class, and the row is shared by twelve of them.

So this column holds the bank *subject* code alone ("math"), and the offering is
composed with the class the caller is asking about. Resolution order stays:
content_offering if set, else board + class + content_subject.

Nullable and additive. content_offering keeps exactly the meaning it has today.

Revision ID: 0083_subject_content_subject
Revises: 0082_subject_content_offering
Create Date: 2026-10-29
"""
from alembic import op

revision = "0083_subject_content_subject"
down_revision = "0082_subject_content_offering"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE subjects ADD COLUMN IF NOT EXISTS content_subject varchar(32)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_subjects_content_subject "
               "ON subjects (content_subject) WHERE content_subject IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_subjects_content_subject")
    op.execute("ALTER TABLE subjects DROP COLUMN IF EXISTS content_subject")
