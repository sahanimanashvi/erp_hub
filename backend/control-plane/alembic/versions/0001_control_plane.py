"""Control plane: school servers, plans, the school directory, AI models and usage.

Seeds the starting point, all editable from the super admin console:

* Plans ``basic``, ``premium`` and ``enterprise`` — the three codes schools
  already carry — every one with AI on and no token cap, so nothing a school
  can do today stops working on deploy. Premium and enterprise have no
  free-chat trial (a paying school's staff are not metered by the four-chat
  wall); basic keeps the four.
* Models for OpenAI (the default), Gemini and Claude, priced at 0: a price is
  entered by an operator from the provider's current rate card, never guessed.
* Routes: everything to gpt-4o.

Revision ID: 0001_control_plane
Revises:
Create Date: 2026-09-21
"""

from alembic import op

revision = "0001_control_plane"
down_revision = None
branch_labels = None
depends_on = None

_STAMPS = (
    "created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()"
)


def upgrade() -> None:
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_deployments (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            code varchar(40) NOT NULL UNIQUE,
            name varchar(120) NOT NULL,
            kind varchar(16) NOT NULL DEFAULT 'shared',
            region varchar(60),
            api_url varchar(300) NOT NULL,
            portal_domain varchar(200),
            portal_urls jsonb,
            status varchar(16) NOT NULL DEFAULT 'active',
            secret_hash varchar(64) NOT NULL UNIQUE,
            secret_enc text NOT NULL,
            last_seen_at timestamptz,
            health jsonb,
            {_STAMPS}
        )""")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_plans (
            code varchar(16) PRIMARY KEY,
            name varchar(80) NOT NULL,
            description text,
            price_monthly bigint NOT NULL DEFAULT 0,
            currency varchar(3) NOT NULL DEFAULT 'INR',
            ai_enabled boolean NOT NULL DEFAULT true,
            ai_features jsonb NOT NULL DEFAULT '[]'::jsonb,
            ai_monthly_tokens bigint NOT NULL DEFAULT 0,
            ai_user_monthly_tokens bigint NOT NULL DEFAULT 0,
            ai_trial_chats integer NOT NULL DEFAULT 4,
            active boolean NOT NULL DEFAULT true,
            sort integer NOT NULL DEFAULT 0,
            {_STAMPS}
        )""")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_schools (
            school_id uuid PRIMARY KEY,
            deployment_id uuid NOT NULL REFERENCES cp_deployments(id) ON DELETE RESTRICT,
            slug varchar(120) NOT NULL UNIQUE,
            name varchar(255) NOT NULL,
            status varchar(32) NOT NULL DEFAULT 'active',
            plan_code varchar(16) NOT NULL REFERENCES cp_plans(code) ON DELETE RESTRICT,
            subscription_status varchar(16) NOT NULL DEFAULT 'active',
            period_start date,
            period_end date,
            ai_enabled_override boolean,
            ai_monthly_tokens_override bigint,
            ai_user_monthly_tokens_override bigint,
            notes text,
            students integer NOT NULL DEFAULT 0,
            staff integer NOT NULL DEFAULT 0,
            synced_at timestamptz,
            pushed_at timestamptz,
            push_error text,
            {_STAMPS}
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cp_schools_deployment ON cp_schools (deployment_id)")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_ai_models (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            provider varchar(16) NOT NULL,
            model varchar(100) NOT NULL,
            label varchar(120) NOT NULL,
            input_price_per_m numeric(12,4) NOT NULL DEFAULT 0,
            output_price_per_m numeric(12,4) NOT NULL DEFAULT 0,
            vision boolean NOT NULL DEFAULT true,
            enabled boolean NOT NULL DEFAULT true,
            {_STAMPS},
            CONSTRAINT uq_cp_ai_model UNIQUE (provider, model)
        )""")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_ai_routes (
            feature varchar(40) PRIMARY KEY,
            primary_model_id uuid NOT NULL REFERENCES cp_ai_models(id) ON DELETE RESTRICT,
            fallback_model_id uuid REFERENCES cp_ai_models(id) ON DELETE SET NULL,
            {_STAMPS}
        )""")
    op.execute(f"""
        CREATE TABLE IF NOT EXISTS cp_provider_keys (
            provider varchar(16) PRIMARY KEY,
            key_enc text NOT NULL,
            base_url varchar(300),
            {_STAMPS}
        )""")
    op.execute("""
        CREATE TABLE IF NOT EXISTS cp_ai_usage (
            id bigserial PRIMARY KEY,
            created_at timestamptz NOT NULL DEFAULT now(),
            deployment_id uuid,
            school_id uuid,
            user_id varchar(64),
            user_role varchar(40),
            user_email varchar(320),
            feature varchar(64) NOT NULL,
            feature_group varchar(40) NOT NULL,
            provider varchar(16),
            model varchar(100),
            tokens_in integer NOT NULL DEFAULT 0,
            tokens_out integer NOT NULL DEFAULT 0,
            cost_micros bigint NOT NULL DEFAULT 0,
            latency_ms integer NOT NULL DEFAULT 0,
            status varchar(16) NOT NULL,
            error text
        )""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_cp_ai_usage_created ON cp_ai_usage (created_at)")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_cp_ai_usage_school ON cp_ai_usage (school_id, created_at)"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_cp_ai_usage_user ON cp_ai_usage (user_id, created_at)"
    )
    op.execute("""
        CREATE TABLE IF NOT EXISTS cp_login_routes (
            email varchar(320) NOT NULL,
            deployment_id uuid NOT NULL REFERENCES cp_deployments(id) ON DELETE CASCADE,
            memberships jsonb NOT NULL DEFAULT '[]'::jsonb,
            seen_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (email, deployment_id)
        )""")

    # ---- seeds -------------------------------------------------------------
    op.execute("""
        INSERT INTO cp_plans (code, name, description, ai_enabled, ai_trial_chats, sort) VALUES
          ('basic', 'Basic', 'The core ERP.', true, 4, 1),
          ('premium', 'Premium', 'The ERP with the AI tools for every portal.', true, 0, 2),
          ('enterprise', 'Enterprise', 'Everything, with the smart board and priority support.', true, 0, 3)
        ON CONFLICT (code) DO NOTHING""")
    op.execute("""
        INSERT INTO cp_ai_models (provider, model, label, vision) VALUES
          ('openai', 'gpt-4o', 'OpenAI GPT-4o', true),
          ('openai', 'gpt-4o-mini', 'OpenAI GPT-4o mini', true),
          ('gemini', 'gemini-2.5-flash', 'Gemini 2.5 Flash', true),
          ('gemini', 'gemini-2.5-pro', 'Gemini 2.5 Pro', true),
          ('anthropic', 'claude-sonnet-5', 'Claude Sonnet 5', true)
        ON CONFLICT (provider, model) DO NOTHING""")
    op.execute("""
        INSERT INTO cp_ai_routes (feature, primary_model_id)
        SELECT 'default', id FROM cp_ai_models WHERE provider = 'openai' AND model = 'gpt-4o'
        ON CONFLICT (feature) DO NOTHING""")


def downgrade() -> None:
    for table in (
        "cp_login_routes",
        "cp_ai_usage",
        "cp_provider_keys",
        "cp_ai_routes",
        "cp_ai_models",
        "cp_schools",
        "cp_plans",
        "cp_deployments",
    ):
        op.execute(f"DROP TABLE IF EXISTS {table}")
