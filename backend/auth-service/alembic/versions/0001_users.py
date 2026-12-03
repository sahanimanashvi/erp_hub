"""users + refresh_tokens (global identity — no RLS).

Revision ID: 0001_users
Revises:
Create Date: 2026-07-01

NOTE: asyncpg runs statements as prepared statements, which forbid multiple
commands per execute(). Every op.execute() below is therefore a SINGLE statement.
"""
from alembic import op

revision = "0001_users"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE users (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            email varchar(320) NOT NULL UNIQUE,
            hashed_password varchar(255),
            full_name varchar(255),
            phone varchar(32),
            is_active boolean NOT NULL DEFAULT true,
            is_verified boolean NOT NULL DEFAULT false,
            is_superadmin boolean NOT NULL DEFAULT false,
            auth_provider varchar(32) NOT NULL DEFAULT 'local',
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX ix_users_email ON users(email)")
    op.execute("CREATE INDEX ix_users_phone ON users(phone)")

    op.execute("""
        CREATE TABLE refresh_tokens (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            jti varchar(64) NOT NULL UNIQUE,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at timestamptz NOT NULL,
            revoked boolean NOT NULL DEFAULT false,
            replaced_by varchar(64),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX ix_refresh_tokens_jti ON refresh_tokens(jti)")
    op.execute("CREATE INDEX ix_refresh_tokens_user_id ON refresh_tokens(user_id)")

    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON users TO skolar_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_tokens TO skolar_app")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS refresh_tokens CASCADE")
    op.execute("DROP TABLE IF EXISTS users CASCADE")
