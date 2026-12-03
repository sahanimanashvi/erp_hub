"""device_tokens — where a push notification is actually delivered.

The notification fan-out has always written an in-app row and, optionally, sent
email or SMS. None of that reaches a phone that is not open. This table is the
missing piece: the FCM registration token for each installed handset.

Keyed on the token, not the user, and deliberately so. A token belongs to an
*install*, not a person — signing in as somebody else on the same handset must
move that token to the new user, or the previous user's notifications keep
arriving on a phone they no longer hold. The upsert in skolar_common/push.py
relies on this primary key to do exactly that.

school_id is nullable because a token is registered right after sign-in, which
can happen before a school is chosen; it is filled in on the next registration
once the scoped token exists.

Revision ID: 0004_device_tokens
Revises: 0003_notice_window
Create Date: 2026-08-24
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004_device_tokens"
down_revision = "0003_notice_window"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "device_tokens",
        sa.Column("token", sa.String(512), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("school_id", postgresql.UUID(as_uuid=True), nullable=True, index=True),
        sa.Column("platform", sa.String(16), nullable=False, server_default="android"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    # Every send resolves tokens by user_id, so that lookup gets its own index.
    op.create_index("ix_device_tokens_user", "device_tokens", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_device_tokens_user", table_name="device_tokens")
    op.drop_table("device_tokens")
