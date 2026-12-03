"""College alumni records.

  college_alumni   what is known of a graduate after they leave: how to reach them,
                   what they do now (employed, higher studies, business, other) and
                   where, and whether they agree to be contacted by the college.
                   Every student of a graduated batch is an alumnus; this row holds
                   what they or the office have added.

Revision ID: 0076_college_alumni
Revises: 0075_college_grievances
Create Date: 2026-10-14
"""
from alembic import op

revision = "0076_college_alumni"
down_revision = "0075_college_grievances"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_alumni (
        student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
        school_id uuid NOT NULL,
        email varchar(160),
        phone varchar(30),
        city varchar(120),
        occupation varchar(16),
        organisation varchar(200),
        designation varchar(160),
        linkedin varchar(240),
        consent boolean NOT NULL DEFAULT false,
        updated_by_self boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_alumni_occupation CHECK (occupation IS NULL OR occupation IN ('employed','higher_studies','business','other'))
    )
    """)
    op.execute("SELECT tenant_rls_policy('college_alumni')")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS college_alumni CASCADE")
