"""Teacher notes: share-with-students switch and AI indexing status on course_materials.

A teacher's notes are course materials with ``category = 'note'``, uploaded per
class section and subject. Three columns make them notes rather than files:

* ``visible_to_students`` — a note can be kept for the teacher (and the AI
  tools) without being handed to the class. Defaults to TRUE so every existing
  resource and lesson plan stays exactly as visible as it was.
* ``description`` — what the note covers, for the teacher's own list.
* ``ai_status`` / ``ai_error`` — whether the text was extracted into the AI
  knowledge store (pending | indexed | unsupported | failed), so the quiz
  builder, assistant and smart board can ground on it, and why not when it
  could not be.

Additive and idempotent.

Revision ID: 0044_teacher_notes
Revises: 0043_merge_site_cms_and_main
Create Date: 2026-09-21
"""
from alembic import op

revision = "0044_teacher_notes"
down_revision = "0043_merge_site_cms_and_main"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE course_materials ADD COLUMN IF NOT EXISTS "
        "visible_to_students boolean NOT NULL DEFAULT true"
    )
    op.execute("ALTER TABLE course_materials ADD COLUMN IF NOT EXISTS description text")
    op.execute("ALTER TABLE course_materials ADD COLUMN IF NOT EXISTS ai_status varchar(16)")
    op.execute("ALTER TABLE course_materials ADD COLUMN IF NOT EXISTS ai_error text")
    # The notes list and the student's study-material view both filter by these.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_course_materials_section_subject "
        "ON course_materials (section_id, subject_id)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_course_materials_section_subject")
    op.execute("ALTER TABLE course_materials DROP COLUMN IF EXISTS ai_error")
    op.execute("ALTER TABLE course_materials DROP COLUMN IF EXISTS ai_status")
    op.execute("ALTER TABLE course_materials DROP COLUMN IF EXISTS description")
    op.execute("ALTER TABLE course_materials DROP COLUMN IF EXISTS visible_to_students")
