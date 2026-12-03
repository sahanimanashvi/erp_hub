"""Which bank subject a school subject is.

A school's subjects are free text ("Maths", "Mathematics", "गणित"), one row per
class per session, so nothing connected them to the content bank's offerings
(cbse.10.math). This holds that mapping, nullable: an unmapped subject still
works, it just gets no syllabus index and no notes, as every subject does today.

The offering code carries the class too, so mapping the subject is enough — no
second column is needed on classes to say which bank class it is.

Revision ID: 0082_subject_content_offering
Revises: 0081_exam_marks_lock
Create Date: 2026-10-26
"""
from alembic import op

revision = "0082_subject_content_offering"
down_revision = "0081_exam_marks_lock"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE subjects ADD COLUMN IF NOT EXISTS content_offering varchar(64)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_subjects_content_offering "
               "ON subjects (content_offering) WHERE content_offering IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_subjects_content_offering")
    op.execute("ALTER TABLE subjects DROP COLUMN IF EXISTS content_offering")
