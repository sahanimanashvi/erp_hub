"""content bank: schema content (LMS-Content/schema/content.sql)

Revision ID: 0001_content_bank
Revises:
Create Date: 2026-10-13
"""
from pathlib import Path

from alembic import op
from sqlalchemy.util import await_only

revision = "0001_content_bank"
down_revision = None
branch_labels = None
depends_on = None

# The reference DDL, run as written: tables, indexes, the pgvector-or-real[]
# switch and the row-level security. Later changes are new migrations, not edits
# to that file.
DDL = Path(__file__).resolve().parents[5] / "LMS-Content" / "schema" / "content.sql"


def _run_script(sql: str) -> None:
    # asyncpg runs a multi-statement script (DO $$ ... $$ blocks included) only
    # outside a prepared statement, so it goes to the driver connection directly.
    driver = op.get_bind().connection.dbapi_connection.driver_connection
    await_only(driver.execute(sql))


def upgrade() -> None:
    _run_script(DDL.read_text(encoding="utf-8"))
    # content.sql sets search_path for its own session; the version table stays in public.
    _run_script("SET search_path = public")


def downgrade() -> None:
    op.execute("DROP SCHEMA IF EXISTS content CASCADE")
