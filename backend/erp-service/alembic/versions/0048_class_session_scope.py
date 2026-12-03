"""Class names are unique per SESSION, not per school.

`classes` has carried `academic_year_id` since the Add Class screen grew its
Session picker, but the unique key never moved with it: `uq_class_school_name`
is (school_id, name). So a school that opens 2026-27 and starts adding its
classes is told "This school already has a class called 'Class 1'" — for Class
1, then Class 2, then every class it tries to carry over. The new session could
not be populated at all.

Re-keyed on (school, session, name) with NULLS NOT DISTINCT, so the classes
that predate the Session picker (academic_year_id IS NULL) still collide on
name alone exactly as the old key made them.

The index is created CONCURRENTLY-free and non-unique-safe: schools whose data
already violates the new key cannot exist, because the new key is strictly
weaker than the one it replaces.

Revision ID: 0048_class_session_scope
Revises: 0047_homework_questions
Create Date: 2026-09-26
"""
from alembic import op

revision = "0048_class_session_scope"
down_revision = "0047_homework_questions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_class_school_year_name
            ON classes (school_id, academic_year_id, name)
            NULLS NOT DISTINCT
        """
    )
    # Old key was (school_id, name) — a table constraint, not a bare index.
    op.execute("ALTER TABLE classes DROP CONSTRAINT IF EXISTS uq_class_school_name")
    op.execute("DROP INDEX IF EXISTS uq_class_school_name")


def downgrade() -> None:
    # Going back needs the school-wide key to hold, so fold every session's
    # copy of a name back onto the oldest one first — otherwise the constraint
    # cannot be created at all. Sections and students point at the survivor.
    op.execute(
        """
        WITH keep AS (
            SELECT school_id, name, MIN(created_at) AS first_created
              FROM classes GROUP BY school_id, name
        ), survivor AS (
            SELECT c.id, c.school_id, c.name
              FROM classes c JOIN keep k
                ON k.school_id = c.school_id AND k.name = c.name
               AND k.first_created = c.created_at
        ), dupe AS (
            SELECT c.id AS old_id, s.id AS new_id
              FROM classes c JOIN survivor s
                ON s.school_id = c.school_id AND s.name = c.name
             WHERE c.id <> s.id
        )
        UPDATE sections SET class_id = d.new_id FROM dupe d WHERE sections.class_id = d.old_id
        """
    )
    op.execute(
        """
        DELETE FROM classes c
         USING classes s
         WHERE c.school_id = s.school_id AND c.name = s.name
           AND c.created_at > s.created_at
        """
    )
    op.execute("DROP INDEX IF EXISTS uq_class_school_year_name")
    op.execute(
        "ALTER TABLE classes ADD CONSTRAINT uq_class_school_name UNIQUE (school_id, name)"
    )
