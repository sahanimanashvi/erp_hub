"""NAAC / IQAC: the figures the ERP cannot work out, and the IQAC's meetings.

  college_naac_entries   a NAAC metric's value for an academic year that is entered by
                         hand (research grants, extension activities, feedback…), with
                         notes and a link to the evidence
  college_iqac_meetings  the Internal Quality Assurance Cell's meetings: when, agenda,
                         minutes, actions decided, and how many attended

The metrics the ERP can work out (enrolment, pass percentage, placement, grievances…)
are computed when read, not stored.

Revision ID: 0078_college_naac
Revises: 0077_college_obe
Create Date: 2026-10-14
"""
from alembic import op

revision = "0078_college_naac"
down_revision = "0077_college_obe"
branch_labels = None
depends_on = None

TABLES = ("college_naac_entries", "college_iqac_meetings")


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_naac_entries (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        metric_code varchar(16) NOT NULL,
        year varchar(9) NOT NULL,
        value varchar(200),
        notes text,
        evidence_url varchar(500),
        updated_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_naac_entry UNIQUE (school_id, metric_code, year)
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_iqac_meetings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        held_on date NOT NULL,
        title varchar(200) NOT NULL,
        agenda text,
        minutes text,
        actions text,
        attendees integer,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
