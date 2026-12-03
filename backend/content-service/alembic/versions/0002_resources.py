"""content bank: uploaded note files (content.resources)

Revision ID: 0002_resources
Revises: 0001_content_bank
Create Date: 2026-10-26
"""
from alembic import op
from sqlalchemy.util import await_only

revision = "0002_resources"
down_revision = "0001_content_bank"
branch_labels = None
depends_on = None

# A file a platform reviewer uploads for a board's chapter: the NCERT chapter
# PDF, a board's own notes, a syllabus. It sits beside content.items rather than
# in it: an item is a reviewed, schema-validated body that the tutor reasons
# over, while this is bytes in object storage with a title on them.
#
# Platform rows only, so there is no owner_school_id and no row-level security:
# one bank serves every school. A school's own uploads stay in the ERP's
# course_materials, which is already tenant-scoped.
DDL = """
CREATE TABLE content.resources (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    offering_code  text NOT NULL REFERENCES content.offerings(code),
    chapter_id     uuid REFERENCES content.chapters(id),   -- NULL = the whole subject
    topic_id       uuid REFERENCES content.topics(id),

    title          text NOT NULL,
    description    text,
    lang           text NOT NULL DEFAULT 'en',

    resource_kind  text NOT NULL CHECK (resource_kind IN
                   ('notes', 'textbook', 'syllabus', 'worksheet', 'sample_paper', 'solution', 'other')),
    -- whose material it is, so a school can be shown its own board's first
    source         text NOT NULL DEFAULT 'skolar' CHECK (source IN
                   ('ncert', 'cbse', 'icse', 'state', 'skolar', 'other')),
    -- a teacher's copy (answer keys, lesson notes) is not a student's
    audience       text NOT NULL DEFAULT 'both' CHECK (audience IN ('student', 'teacher', 'both')),

    -- the file itself lives in object storage (skolar_common.storage); this is
    -- the reference that store_upload returned, whatever backend is configured
    storage_ref    text NOT NULL,
    mime           text NOT NULL,
    size_bytes     bigint NOT NULL DEFAULT 0,
    sha256         text NOT NULL,
    file_name      text NOT NULL,

    status         text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'retired')),
    position       int NOT NULL DEFAULT 0,
    uploaded_by    uuid,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),

    CHECK (topic_id IS NULL OR chapter_id IS NOT NULL)
);

-- The same file is not uploaded twice. A retired row may repeat, as for items.
CREATE UNIQUE INDEX resources_sha_live ON content.resources (sha256) WHERE status <> 'retired';
-- The browse: a chapter's files in order, or a subject's when chapter_id IS NULL.
CREATE INDEX resources_browse ON content.resources (offering_code, chapter_id, position)
    WHERE status = 'published';
CREATE INDEX resources_chapter ON content.resources (chapter_id) WHERE status = 'published';
"""


def _run(sql: str) -> None:
    # As in 0001: a multi-statement script goes to the driver connection, since
    # asyncpg will not run one inside a prepared statement.
    driver = op.get_bind().connection.dbapi_connection.driver_connection
    await_only(driver.execute(sql))


def upgrade() -> None:
    _run(DDL)


def downgrade() -> None:
    _run("DROP TABLE IF EXISTS content.resources")
