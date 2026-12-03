"""Document and certificate templates, with versions and issued documents.

Master spec §23–26, §40–41 and §50–51 — "this is a major requirement… the school
must NOT need a developer to change certificate layouts".

Three tables, and the middle one is the point:

  document_templates          a school's template for one kind of document
  document_template_versions  every version it has ever had, immutable once used
  issued_documents            what was actually issued, naming the version it was
                              rendered from, with the resolved data snapshotted

§26: "documents already issued should retain the template/version used for
generation". So a version is never edited once a document has been issued from it
— editing creates the next version — and the issued document keeps both the
version id and the data it was rendered with. A transfer certificate reprinted in
2031 then comes out exactly as it was signed in 2026, whatever the school has
done to its letterhead since.

§51: an issued document carries its own number, its issuer, a timestamp, the
template version, the school, and a verification token for the QR code.

Revision ID: 0052_document_templates
Revises: 0051_streams_enrollments
Create Date: 2026-09-26
"""
from alembic import op

revision = "0052_document_templates"
down_revision = "0051_streams_enrollments"
branch_labels = None
depends_on = None

TABLES = ("document_templates", "document_template_versions", "issued_documents")

DDL = [
    """
    CREATE TABLE IF NOT EXISTS document_templates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        doc_type varchar(40) NOT NULL,
        name varchar(120) NOT NULL,
        description text,
        -- The one used when a document of this type is issued without naming a
        -- template. Exactly one per type, enforced by a partial unique index.
        is_default boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true,
        current_version integer NOT NULL DEFAULT 0,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_document_template_name UNIQUE (school_id, doc_type, name)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS document_template_versions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        template_id uuid NOT NULL REFERENCES document_templates(id) ON DELETE CASCADE,
        version integer NOT NULL,
        page_size varchar(12) NOT NULL DEFAULT 'A4',
        orientation varchar(12) NOT NULL DEFAULT 'portrait',
        -- jsonb_build_object, not a JSON literal. SQLAlchemy's text() treats a
        -- colon followed by a number as a bind parameter, so a JSON default
        -- written out with its keys and values refuses to run at all -- and the
        -- same is true of a SQL comment describing one, which is why this
        -- sentence spells none out. Every other migration's JSON default is an
        -- empty object or array, which is why it had not come up before.
        margins jsonb NOT NULL DEFAULT jsonb_build_object(
            'top', 20, 'right', 18, 'bottom', 20, 'left', 18
        ),
        header text NOT NULL DEFAULT '',
        body text NOT NULL DEFAULT '',
        footer text NOT NULL DEFAULT '',
        watermark varchar(64) NOT NULL DEFAULT '',
        styles text NOT NULL DEFAULT '',
        -- The variable paths this version uses, recorded when it is saved, so the
        -- editor can warn about a misspelling without re-rendering.
        variables jsonb NOT NULL DEFAULT '[]'::jsonb,
        notes text,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_document_version UNIQUE (template_id, version),
        CONSTRAINT ck_document_version_page CHECK (page_size IN ('A4','A5','Letter','Legal')),
        CONSTRAINT ck_document_version_orient CHECK (orientation IN ('portrait','landscape'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS issued_documents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        doc_type varchar(40) NOT NULL,
        document_no varchar(64) NOT NULL,
        template_id uuid REFERENCES document_templates(id) ON DELETE SET NULL,
        template_version_id uuid REFERENCES document_template_versions(id) ON DELETE SET NULL,
        template_version integer,
        -- What it is about: student | staff | invoice | payment | admission.
        subject_type varchar(24) NOT NULL DEFAULT 'student',
        subject_id uuid,
        subject_name varchar(200),
        -- The resolved variables, exactly as they were rendered. §26: a reprint in
        -- 2031 must come out as it was signed in 2026.
        data jsonb NOT NULL DEFAULT '{}'::jsonb,
        rendered_html text,
        -- Where the PDF was stored, when one was produced. NULL means the document
        -- is rendered on demand from data + version, which is the common case.
        file_ref text,
        -- §51's QR verification. Random, not derivable from the id, so a token
        -- cannot be guessed from a document number on a photograph.
        verify_token varchar(43) NOT NULL,
        issued_by uuid,
        issued_by_name varchar(120),
        issued_on date NOT NULL DEFAULT CURRENT_DATE,
        revoked_at timestamptz,
        revoke_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_issued_document_no UNIQUE (school_id, doc_type, document_no)
    )
    """,
]

INDEXES = [
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_document_template_default "
    "ON document_templates (school_id, doc_type) WHERE is_default",
    "CREATE INDEX IF NOT EXISTS ix_document_template_type "
    "ON document_templates (school_id, doc_type, is_active)",
    "CREATE INDEX IF NOT EXISTS ix_document_version_template "
    "ON document_template_versions (template_id, version DESC)",
    # Verification is a public lookup by token alone, so it must be indexed and
    # unique across the platform — a QR scanned from a certificate carries no
    # school.
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_issued_document_token "
    "ON issued_documents (verify_token)",
    "CREATE INDEX IF NOT EXISTS ix_issued_document_subject "
    "ON issued_documents (school_id, subject_type, subject_id)",
    "CREATE INDEX IF NOT EXISTS ix_issued_document_recent "
    "ON issued_documents (school_id, doc_type, issued_on DESC)",
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for table in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{table}')")
    for stmt in INDEXES:
        op.execute(stmt)


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
