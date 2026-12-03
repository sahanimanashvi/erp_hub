"""Add course_materials.category to separate Lesson Plans from Resources.

Both the teacher Lesson-Plans and Resources pages store files in
``course_materials``; a ``category`` ('resource' | 'lesson_plan') lets each page
show only its own items. Additive + idempotent.

Revision ID: 0021_material_category
Revises: 0020_homework_attachments
Create Date: 2026-08-08
"""
from alembic import op

revision = "0021_material_category"
down_revision = "0020_homework_attachments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE course_materials ADD COLUMN IF NOT EXISTS "
        "category varchar(24) NOT NULL DEFAULT 'resource'"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE course_materials DROP COLUMN IF EXISTS category")
