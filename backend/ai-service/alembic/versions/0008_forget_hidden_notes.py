"""Forget the indexed copies of notes a teacher has not shared with the class.

Until now every teacher note was sent to the AI index whether or not the class
could see it, and the students' tutor retrieves from that same index with no
visibility filter: a note kept back from the class (an answer key, a draft
test) could be read back to the class by the tutor. The ERP now indexes only
shared notes and takes a note out when it is hidden (erp-service
routes/course_materials.py); this removes the copies already there, and marks
those notes "not sent to AI" again, so sharing one later sends it afresh.

erp-service migrates before this service (deploy/backend/migrate.sh), so
course_materials exists; the check below only keeps a partial local database
from failing. Both tables carry the tenant RLS policy, hence the bypass, which
lasts for this migration's transaction only.

Revision ID: 0008_forget_hidden_notes
Revises: 0007_usage_status
Create Date: 2026-12-04
"""
from alembic import op

revision = "0008_forget_hidden_notes"
down_revision = "0007_usage_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL app.bypass_rls = 'on'")
    op.execute("""
        DO $$
        BEGIN
          IF to_regclass('course_materials') IS NOT NULL THEN
            DELETE FROM ai_documents d USING course_materials m
             WHERE d.material_id = m.id AND m.visible_to_students IS NOT TRUE;
            UPDATE course_materials SET ai_status = NULL, ai_error = NULL
             WHERE visible_to_students IS NOT TRUE AND ai_status IS NOT NULL;
          END IF;
        END $$;
    """)


def downgrade() -> None:
    # Nothing to restore: the text is re-read from the note when it is shared.
    pass
