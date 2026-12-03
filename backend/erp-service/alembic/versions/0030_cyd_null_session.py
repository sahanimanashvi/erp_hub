"""Make the class-year upsert key dedupe when no session is picked.

`uq_class_year_detail` was a plain unique index over
(school_id, class_id, academic_year_id, year_no). Session is optional on the
Add Class Details screen, and in Postgres NULL is never equal to NULL — so for
a class saved without a session the index matched nothing, ON CONFLICT never
fired, and every re-submit stacked another Year 1 row instead of editing the
one already there.

Recreated with NULLS NOT DISTINCT (Postgres 15+), which makes two NULL sessions
count as the same key. The route keeps using the same index_elements, so no
query changes.

Existing duplicates have to be collapsed first or the index cannot be built:
keeps the most recently updated row per key and drops the rest, which is the
row the screen last wrote and therefore the one the user believes is saved.

Revision ID: 0030_cyd_null_session
Revises: 0029_class_year_details
Create Date: 2026-08-14
"""
from alembic import op

revision = "0030_cyd_null_session"
down_revision = "0029_class_year_details"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Only NULL-session rows can have duplicated, since the old index already
    # deduped every key whose academic_year_id was set.
    op.execute(
        """
        DELETE FROM class_year_details a
        USING class_year_details b
        WHERE a.academic_year_id IS NULL
          AND b.academic_year_id IS NULL
          AND a.school_id = b.school_id
          AND a.class_id  = b.class_id
          AND a.year_no   = b.year_no
          AND (a.updated_at, a.id) < (b.updated_at, b.id)
        """
    )
    op.execute("DROP INDEX IF EXISTS uq_class_year_detail")
    op.execute(
        """
        CREATE UNIQUE INDEX uq_class_year_detail
            ON class_year_details (school_id, class_id, academic_year_id, year_no)
            NULLS NOT DISTINCT
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_class_year_detail")
    op.execute(
        """
        CREATE UNIQUE INDEX uq_class_year_detail
            ON class_year_details (school_id, class_id, academic_year_id, year_no)
        """
    )
