"""College placement cell: companies, drives and applications.

  college_companies          a recruiter: name, sector, website, contact person
  college_placement_drives   a company's drive: the role, CTC (lakh a year), where,
                             when, the last day to apply, and who may apply (minimum
                             CGPA, most backlogs, which programmes; none = all)
  college_placement_apps     a student applying to a drive, and how far they got:
                             applied, shortlisted, selected (with the offer), rejected,
                             or withdrawn by the student

Revision ID: 0074_college_placement
Revises: 0073_college_examiners
Create Date: 2026-10-14
"""
from alembic import op

revision = "0074_college_placement"
down_revision = "0073_college_examiners"
branch_labels = None
depends_on = None

TABLES = ("college_companies", "college_placement_drives", "college_placement_apps")


def upgrade() -> None:
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_companies (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        name varchar(160) NOT NULL,
        sector varchar(80),
        website varchar(200),
        contact_name varchar(120),
        contact_email varchar(160),
        contact_phone varchar(30),
        notes varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_company UNIQUE (school_id, name)
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_placement_drives (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        company_id uuid NOT NULL REFERENCES college_companies(id) ON DELETE RESTRICT,
        role varchar(160) NOT NULL,
        ctc_lpa numeric(8,2),
        location varchar(120),
        drive_date date,
        apply_by date,
        min_cgpa numeric(4,2),
        max_backlogs integer,
        programme_ids uuid[] NOT NULL DEFAULT '{}',
        description text,
        status varchar(10) NOT NULL DEFAULT 'open',
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_college_drive_status CHECK (status IN ('open','closed','completed'))
    )
    """)
    op.execute("""
    CREATE TABLE IF NOT EXISTS college_placement_apps (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        drive_id uuid NOT NULL REFERENCES college_placement_drives(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        status varchar(12) NOT NULL DEFAULT 'applied',
        offer_ctc_lpa numeric(8,2),
        remarks varchar(300),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_college_placement_app UNIQUE (drive_id, student_id),
        CONSTRAINT ck_college_app_status CHECK (status IN ('applied','shortlisted','selected','rejected','withdrawn'))
    )
    """)
    for t in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{t}')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_college_apps_student ON college_placement_apps (school_id, student_id)")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t} CASCADE")
