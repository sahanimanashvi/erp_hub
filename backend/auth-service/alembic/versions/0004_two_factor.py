"""users: an authenticator app for signing in (app/services/two_factor.py).

``totp_secret`` is the TOTP secret, encrypted; ``totp_enabled_at`` says when the
first code from it was accepted (null: none, or not yet confirmed);
``totp_last_step`` is the time step of the last accepted code, so a code cannot
be used twice.
"""

import sqlalchemy as sa
from alembic import op

revision = "0004_two_factor"
down_revision = "0003_login_owner"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("totp_secret", sa.String(255), nullable=True))
    op.add_column("users", sa.Column("totp_enabled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("totp_last_step", sa.BigInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "totp_last_step")
    op.drop_column("users", "totp_enabled_at")
    op.drop_column("users", "totp_secret")
