"""custom_field_definitions — a school adds its own fields without a migration.

Master spec §5, including its instruction: "do not create database migrations
for every school-created custom field". So a definition is a row here and its
values live in the entity's existing JSONB bag, under the reserved ``custom``
key — ``students.profile.custom``, ``staff.profile.custom``,
``admission_applications.extra.custom``, ``guardians.extra.custom``.

Admissions and guardians had no bag, so they get one. Both default to '{}' and
are NOT NULL, which keeps every read free of a null check.

Revision ID: 0050_custom_fields
Revises: 0049_numbering_rules
Create Date: 2026-09-26
"""
from alembic import op

revision = "0050_custom_fields"
down_revision = "0049_numbering_rules"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS custom_field_definitions (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id uuid NOT NULL,
            entity varchar(32) NOT NULL,
            field_key varchar(40) NOT NULL,
            label varchar(120) NOT NULL,
            help_text text,
            data_type varchar(16) NOT NULL,
            required boolean NOT NULL DEFAULT false,
            default_value text,
            options jsonb NOT NULL DEFAULT '[]'::jsonb,
            validation jsonb NOT NULL DEFAULT '{}'::jsonb,
            visibility jsonb NOT NULL DEFAULT '{}'::jsonb,
            display_order integer NOT NULL DEFAULT 0,
            active boolean NOT NULL DEFAULT true,
            created_by uuid,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT uq_custom_field_key UNIQUE (school_id, entity, field_key),
            CONSTRAINT ck_custom_field_type CHECK (data_type IN (
                'text','textarea','number','decimal','date','datetime','boolean',
                'select','multiselect','file','image','email','phone','url'
            )),
            CONSTRAINT ck_custom_field_entity CHECK (entity IN (
                'student','staff','admission','guardian'
            ))
        )
        """
    )
    op.execute("SELECT tenant_rls_policy('custom_field_definitions')")
    # The form asks one question: this entity's active fields, in order.
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_custom_field_entity_order "
        "ON custom_field_definitions (school_id, entity, display_order)"
    )
    op.execute(
        "ALTER TABLE admission_applications "
        "ADD COLUMN IF NOT EXISTS extra jsonb NOT NULL DEFAULT '{}'::jsonb"
    )
    op.execute(
        "ALTER TABLE guardians "
        "ADD COLUMN IF NOT EXISTS extra jsonb NOT NULL DEFAULT '{}'::jsonb"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE guardians DROP COLUMN IF EXISTS extra")
    op.execute("ALTER TABLE admission_applications DROP COLUMN IF EXISTS extra")
    op.execute("DROP TABLE IF EXISTS custom_field_definitions")
