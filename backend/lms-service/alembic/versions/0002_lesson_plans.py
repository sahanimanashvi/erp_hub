"""Lesson plans — reconstructed from the live schema.

This revision already existed in the database (`alembic_version_lms` read
`0002_lesson_plans`) but the file was never committed, so `alembic upgrade head`
failed with "Can't locate revision identified by '0002_lesson_plans'" and every
lms-service migration was blocked behind it. Nothing surfaced the failure because
deploy.sh's migration loop was itself a no-op — see the venv guard it used to have.

The DDL here is introspected from the deployed table (columns, the status CHECK,
both FKs, both indexes, RLS and grants all verified against production on
2026-08-17), so this is a faithful reconstruction rather than a guess. It is
written idempotently: a no-op where the table already exists, and correct on a
fresh database.

Note for whoever owns LMS: `lesson_plans` has no ORM model in `app/models.py` and
no reader anywhere in the repo — the teacher portal's Lesson Plans page goes
through erp-service `course_materials` with `category='lesson_plan'` instead. The
table is empty. It is preserved here to make the repo agree with production; if it
is genuinely dead, drop it in a follow-up revision rather than by editing this one.

Revision ID: 0002_lesson_plans
Revises: 0001_lms_core
Create Date: 2026-08-17
"""
from alembic import op

revision = "0002_lesson_plans"
down_revision = "0001_lms_core"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS lesson_plans (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            teacher_id uuid, subject_id uuid, section_id uuid,
            course_id uuid REFERENCES courses(id) ON DELETE SET NULL,
            lesson_id uuid REFERENCES lessons(id) ON DELETE SET NULL,
            title varchar(200) NOT NULL,
            topic varchar(200),
            plan_date date,
            start_time time,
            duration_mins integer NOT NULL DEFAULT 40,
            objectives text, activities text, materials text,
            homework text, assessment text,
            status varchar(16) NOT NULL DEFAULT 'draft',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT ck_lesson_plan_status
                CHECK (status IN ('draft', 'published', 'completed'))
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_lesson_plans_teacher"
        " ON lesson_plans (school_id, teacher_id, plan_date DESC)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_lesson_plans_section"
        " ON lesson_plans (school_id, section_id, plan_date)"
    )
    # tenant_rls_policy() is defined by 0001 and is itself idempotent
    # (CREATE OR REPLACE + DROP POLICY IF EXISTS), so re-running is safe.
    op.execute("SELECT tenant_rls_policy('lesson_plans')")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON lesson_plans TO skolar_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS lesson_plans CASCADE")
