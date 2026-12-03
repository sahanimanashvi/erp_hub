"""Home Tutor marketplace tables + RLS.

Self-contained tenant_rls_policy (no boot-order dependency). One statement per
execute() (asyncpg). References to users/students are plain UUIDs (no cross-service
FK). FKs within the marketplace are enforced.

Revision ID: 0001_tutor_core
Revises:
Create Date: 2026-07-03
"""
from alembic import op

revision = "0001_tutor_core"
down_revision = None
branch_labels = None
depends_on = None

RLS_HELPER = """
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""

TABLES = ["tutor_profiles", "tutor_bookings", "tutor_reviews"]

DDL = [
    """
    CREATE TABLE tutor_profiles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        user_id uuid NOT NULL,
        display_name varchar(120) NOT NULL,
        headline varchar(200),
        bio text,
        subjects jsonb NOT NULL DEFAULT '[]'::jsonb,
        hourly_rate numeric(8,2) NOT NULL DEFAULT 0,
        experience_years integer NOT NULL DEFAULT 0,
        mode varchar(12) NOT NULL DEFAULT 'online',
        city varchar(120),
        is_active boolean NOT NULL DEFAULT true,
        rating_avg numeric(3,2) NOT NULL DEFAULT 0,
        rating_count integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_tutor_profile_user UNIQUE (user_id)
    )
    """,
    """
    CREATE TABLE tutor_bookings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        tutor_profile_id uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
        requester_id uuid NOT NULL,
        student_id uuid,
        subject varchar(120) NOT NULL,
        scheduled_at timestamptz NOT NULL,
        duration_mins integer NOT NULL DEFAULT 60,
        mode varchar(12) NOT NULL DEFAULT 'online',
        status varchar(12) NOT NULL DEFAULT 'requested',
        notes text,
        price numeric(8,2),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE tutor_reviews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        booking_id uuid NOT NULL REFERENCES tutor_bookings(id) ON DELETE CASCADE,
        tutor_profile_id uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
        reviewer_id uuid NOT NULL,
        rating integer NOT NULL,
        comment text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_tutor_review_booking UNIQUE (booking_id)
    )
    """,
]

INDEXES = [
    "CREATE INDEX ix_tutor_profiles_school ON tutor_profiles(school_id)",
    "CREATE INDEX ix_tutor_profiles_user ON tutor_profiles(user_id)",
    "CREATE INDEX ix_tutor_bookings_school ON tutor_bookings(school_id)",
    "CREATE INDEX ix_tutor_bookings_profile ON tutor_bookings(tutor_profile_id)",
    "CREATE INDEX ix_tutor_bookings_requester ON tutor_bookings(requester_id)",
    "CREATE INDEX ix_tutor_bookings_status ON tutor_bookings(status)",
    "CREATE INDEX ix_tutor_reviews_school ON tutor_reviews(school_id)",
    "CREATE INDEX ix_tutor_reviews_profile ON tutor_reviews(tutor_profile_id)",
    "CREATE INDEX ix_tutor_reviews_booking ON tutor_reviews(booking_id)",
]


def upgrade() -> None:
    op.execute(RLS_HELPER)
    for stmt in DDL:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)
    for tbl in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")


def downgrade() -> None:
    for tbl in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
