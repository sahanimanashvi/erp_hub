"""Course materials — study files (PDF / image / doc) uploaded per class section.
The file bytes are stored base64 in the row (small study files); the list query
excludes the data column so browsing stays light.

Revision ID: 0016_course_materials
Revises: 0015_student_records
Create Date: 2026-07-28
"""
from alembic import op

revision = "0016_course_materials"
down_revision = "0015_student_records"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS course_materials (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            section_id uuid,
            subject_id uuid,
            title varchar(200) NOT NULL,
            file_name varchar(255) NOT NULL,
            file_type varchar(100) NOT NULL,
            file_size integer NOT NULL DEFAULT 0,
            file_data text NOT NULL,
            uploaded_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_course_materials_school_section ON course_materials (school_id, section_id)")
    op.execute("SELECT tenant_rls_policy('course_materials')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS course_materials")
