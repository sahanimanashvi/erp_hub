"""numbering_rules — the configurable, backend-guaranteed document number.

Master spec §27. Each school configures prefix, suffix, separator, whether the
year or the academic session appears, the campus code, the padding and when the
sequence resets; the counter is a row, so allocating it takes a row lock and two
clerks pressing Issue in the same second cannot be handed the same number.

Replaces the per-feature invention of numbers — certificates read every existing
number and added one to the largest, which is both unconfigurable and a race.

Backfills the certificate counter from the numbers already issued, so the first
certificate issued after this migration continues the school's existing series
instead of restarting at 1 and colliding.

Revision ID: 0049_numbering_rules
Revises: 0048_class_session_scope
Create Date: 2026-09-26
"""
from alembic import op

revision = "0049_numbering_rules"
down_revision = "0048_class_session_scope"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS numbering_rules (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            doc_type varchar(40) NOT NULL,
            prefix varchar(16) NOT NULL DEFAULT '',
            suffix varchar(16) NOT NULL DEFAULT '',
            separator varchar(4) NOT NULL DEFAULT '-',
            include_year boolean NOT NULL DEFAULT true,
            include_session boolean NOT NULL DEFAULT false,
            include_campus boolean NOT NULL DEFAULT false,
            padding integer NOT NULL DEFAULT 5,
            next_seq integer NOT NULL DEFAULT 1,
            reset_rule varchar(12) NOT NULL DEFAULT 'yearly',
            period_key varchar(16) NOT NULL DEFAULT '',
            active boolean NOT NULL DEFAULT true,
            updated_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_numbering_school_type UNIQUE (school_id, doc_type),
            CONSTRAINT ck_numbering_padding CHECK (padding BETWEEN 1 AND 12),
            CONSTRAINT ck_numbering_reset CHECK (
                reset_rule IN ('never', 'yearly', 'monthly', 'session')
            )
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('numbering_rules')")

    # Continue the certificate series a school already has. The old format was
    # CERT/<year>/<4 digits>; only the trailing sequence and the year matter.
    op.execute(
        """
        INSERT INTO numbering_rules
            (school_id, doc_type, prefix, separator, padding, next_seq,
             reset_rule, period_key)
        SELECT school_id,
               'certificate',
               'CERT',
               '/',
               4,
               MAX(regexp_replace(certificate_no, '^.*?(\\d+)$', '\\1')::int) + 1,
               'yearly',
               to_char(now(), 'YYYY')
          FROM certificates
         WHERE certificate_no ~ '\\d+$'
           AND certificate_no LIKE 'CERT/' || to_char(now(), 'YYYY') || '/%'
         GROUP BY school_id
        ON CONFLICT (school_id, doc_type) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS numbering_rules")
