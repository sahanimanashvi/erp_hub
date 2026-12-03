"""Outcome-based education: programme and course outcomes, their mapping, and what each assessment tests.

  college_outcomes          a programme's outcomes: POs and programme-specific PSOs
  college_course_outcomes   a course's outcomes (CO1, CO2…), with their Bloom level
  college_co_po             how strongly a course outcome serves a programme outcome
                            (1 low, 2 medium, 3 high)
  college_component_cos     which course outcomes an assessment component tests

Attainment is worked out from the marks; its targets and levels are the school_settings
key "college_obe".

Revision ID: 0077_college_obe
Revises: 0076_college_alumni
Create Date: 2026-10-14
"""
from alembic import op

revision = "0077_college_obe"
down_revision = "0076_college_alumni"
branch_labels = None
depends_on = None

TABLES = ("college_outcomes", "college_course_outcomes", "college_co_po", "college_component_cos")


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_outcomes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        programme_id uuid NOT NULL REFERENCES college_programmes(id) ON DELETE CASCADE,
        kind varchar(4) NOT NULL DEFAULT 'PO',
        code varchar(12) NOT NULL,
        statement varchar(600) NOT NULL,
        position integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_outcome UNIQUE (programme_id, code),
        CONSTRAINT ck_college_outcome_kind CHECK (kind IN ('PO','PSO'))
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_course_outcomes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        course_id uuid NOT NULL REFERENCES college_courses(id) ON DELETE CASCADE,
        code varchar(12) NOT NULL,
        statement varchar(600) NOT NULL,
        bloom varchar(12),
        position integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_course_outcome UNIQUE (course_id, code),
        CONSTRAINT ck_college_co_bloom CHECK (bloom IS NULL OR bloom IN ('remember','understand','apply','analyse','evaluate','create'))
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_co_po (
        co_id uuid NOT NULL REFERENCES college_course_outcomes(id) ON DELETE CASCADE,
        po_id uuid NOT NULL REFERENCES college_outcomes(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        strength smallint NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (co_id, po_id),
        CONSTRAINT ck_college_co_po_strength CHECK (strength BETWEEN 1 AND 3)
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_component_cos (
        component_id uuid NOT NULL REFERENCES college_components(id) ON DELETE CASCADE,
        co_id uuid NOT NULL REFERENCES college_course_outcomes(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (component_id, co_id)
    )
    """)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
