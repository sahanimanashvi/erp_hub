"""Manage Exam fields — term, marks inclusion, enabled, class-year scoping.

The Manage Exam screen defines an exam against a **class-year** (session + class +
year/semester), not a section: one "Unit Test 1" for Nursery, sat by every section
of it. It also carries fields `erp_exams` had nowhere to put — the term it belongs
to, whether its marks count toward the final result, an enabled flag, a
description, and the hall plan it uses.

`section_id` therefore becomes nullable. A row with a section is scoped to that
one section (how the Manage Exam Schedule screen creates them); a row without one
covers every section of its class-year, and the roster is resolved from the class.

`max_internal_exam` on class_year_details already existed and was unused — it is
what caps the number of internal exams the screen will accept.

Additive; existing exams keep their section and are unaffected.

Revision ID: 0034_exam_manage
Revises: 0033_exam_papers
Create Date: 2026-08-17
"""
from alembic import op

revision = "0034_exam_manage"
down_revision = "0033_exam_papers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE erp_exams
            ADD COLUMN IF NOT EXISTS class_year_detail_id uuid,
            ADD COLUMN IF NOT EXISTS academic_year_id     uuid,
            ADD COLUMN IF NOT EXISTS class_id             uuid,
            ADD COLUMN IF NOT EXISTS exam_term            varchar(32) NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS description          text NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS hall_plan            varchar(128),
            -- "Marks Consider In Exam": whether this exam's marks roll up into the
            -- final result, or it is practice that is recorded but not counted.
            ADD COLUMN IF NOT EXISTS marks_include        boolean NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS is_enabled           boolean NOT NULL DEFAULT true
        """
    )
    # An exam can now be defined for a whole class-year rather than one section.
    op.execute("ALTER TABLE erp_exams ALTER COLUMN section_id DROP NOT NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_erp_exams_class_year ON erp_exams (class_year_detail_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_erp_exams_class ON erp_exams (class_id)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_erp_exams_class")
    op.execute("DROP INDEX IF EXISTS ix_erp_exams_class_year")
    # Not restoring NOT NULL: rows created against a class-year have no section to
    # put back, so re-adding the constraint would fail.
    op.execute(
        """
        ALTER TABLE erp_exams
            DROP COLUMN IF EXISTS class_year_detail_id,
            DROP COLUMN IF EXISTS academic_year_id,
            DROP COLUMN IF EXISTS class_id,
            DROP COLUMN IF EXISTS exam_term,
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS hall_plan,
            DROP COLUMN IF EXISTS marks_include,
            DROP COLUMN IF EXISTS is_enabled
        """
    )
