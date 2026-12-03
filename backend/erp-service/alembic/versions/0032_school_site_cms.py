"""School website CMS — per-school public site: template, page tree, media.

Backs the Website module in the principal portal and the public renderer that
serves ``<slug>.skolarbot.com``. Three tables:

``site_settings``  one row per school — which template, the theme overrides, the
                   shared header/footer content, and whether the site is live.
``site_pages``     the page tree. ``parent_id`` gives one level of nesting, so
                   ``/about`` and ``/about/vision-mission`` are two rows.
``site_media``     uploaded images, keyed to objects in the storage bucket.

**Draft vs published.** Both settings and pages carry ``content`` (what the
principal is editing) and ``published_content`` (what the public renderer
serves). Publishing copies one into the other. Two columns rather than a
revisions table because the requirement is "edit safely, then go live", not
"restore last Tuesday" — and a revisions table nobody reads is a table that
still has to be migrated forever.

**Why the page slug is guarded in application code, not here.** A page slugged
``api`` collides with the renderer's own ``/api/*`` routes, which live in a Next
app, not in this database — so no constraint can see the conflict. The check is
``skolar_common.reserved.is_reserved_page_slug``, applied on create and rename.
What the database *can* enforce is uniqueness within the tree, below.

Revision ID: 0032_school_site_cms
Revises: 0031_subject_details
Create Date: 2026-08-17
"""
from alembic import op

revision = "0032_school_site_cms"
down_revision = "0031_subject_details"
branch_labels = None
depends_on = None

_TABLES = ("site_settings", "site_pages", "site_media")


def upgrade() -> None:
    # ---- site_settings: one row per school -------------------------------
    # school_id is the primary key, not a plain column: a school has exactly one
    # website, and making that structural means no code path can create a second.
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS site_settings (
            school_id         uuid PRIMARY KEY,
            template_key      varchar(64)  NOT NULL DEFAULT 'classic',
            theme             jsonb        NOT NULL DEFAULT '{}',
            content           jsonb        NOT NULL DEFAULT '{}',
            published_content jsonb,
            status            varchar(16)  NOT NULL DEFAULT 'draft',
            published_at      timestamptz,
            published_by      uuid,
            created_at        timestamptz  NOT NULL DEFAULT now(),
            updated_at        timestamptz  NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        """
        ALTER TABLE site_settings
            ADD CONSTRAINT ck_site_settings_status
            CHECK (status IN ('draft', 'published'))
        """
    )

    # ---- site_pages: the tree --------------------------------------------
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS site_pages (
            id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id         uuid         NOT NULL,
            parent_id         uuid         REFERENCES site_pages(id) ON DELETE CASCADE,
            slug              varchar(120) NOT NULL,
            title             varchar(200) NOT NULL,
            nav_label         varchar(120),
            is_home           boolean      NOT NULL DEFAULT false,
            show_in_nav       boolean      NOT NULL DEFAULT true,
            sort_order        integer      NOT NULL DEFAULT 0,
            content           jsonb        NOT NULL DEFAULT '{}',
            published_content jsonb,
            status            varchar(16)  NOT NULL DEFAULT 'draft',
            seo               jsonb        NOT NULL DEFAULT '{}',
            created_at        timestamptz  NOT NULL DEFAULT now(),
            updated_at        timestamptz  NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        """
        ALTER TABLE site_pages
            ADD CONSTRAINT ck_site_pages_status
            CHECK (status IN ('draft', 'published'))
        """
    )

    # NULLS NOT DISTINCT is the point: top-level pages have parent_id IS NULL,
    # and Postgres's default treats every NULL as distinct — so without it two
    # top-level pages could both claim "about" and the renderer would have to
    # pick one arbitrarily. Scoped to parent_id (not the whole school) so
    # /about and /academics/about can legitimately coexist.
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_site_page_slug
            ON site_pages (school_id, parent_id, slug)
            NULLS NOT DISTINCT
        """
    )
    # Exactly one home page per school. A partial unique index expresses
    # "at most one row WHERE is_home" without a trigger.
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_site_page_home
            ON site_pages (school_id) WHERE is_home
        """
    )
    # The renderer's hot path: every public request walks the tree for one school.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_site_pages_tree "
        "ON site_pages (school_id, parent_id, sort_order)"
    )

    # ---- site_media -------------------------------------------------------
    # storage_key is the object key in the bucket (see skolar_common/storage.py);
    # the bytes never live in Postgres.
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS site_media (
            id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id    uuid         NOT NULL,
            storage_key  varchar(512) NOT NULL,
            filename     varchar(255) NOT NULL,
            content_type varchar(128) NOT NULL,
            size_bytes   bigint       NOT NULL DEFAULT 0,
            width        integer,
            height       integer,
            alt_text     varchar(255),
            uploaded_by  uuid,
            created_at   timestamptz  NOT NULL DEFAULT now(),
            -- TenantBase carries updated_at on every model, so the column has to
            -- exist here too or SQLAlchemy writes to a column that isn't there.
            updated_at   timestamptz  NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_site_media_key "
        "ON site_media (school_id, storage_key)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_site_media_recent "
        "ON site_media (school_id, created_at DESC)"
    )

    # ---- RLS --------------------------------------------------------------
    # One statement per execute() — asyncpg rejects multi-statement strings.
    # The public renderer does NOT read through these policies: it is anonymous,
    # so it has no app.current_school_id to set. It goes through the dedicated
    # public endpoint, which resolves the school from the hostname and reads
    # published content only.
    for tbl in _TABLES:
        op.execute(f"SELECT tenant_rls_policy('{tbl}')")


def downgrade() -> None:
    for tbl in reversed(_TABLES):
        op.execute(f"DROP TABLE IF EXISTS {tbl} CASCADE")
