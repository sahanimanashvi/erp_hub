"""Async Alembic environment for content-service.

The bank lives in its own database (CONTENT_DATABASE_URL). With none set there
is nothing to migrate, and deploy.sh's every-service loop passes over it. The
database is created on first run when the role is allowed to.
"""

import asyncio
import sys
from logging.config import fileConfig

import asyncpg
from alembic import context
from app.settings import get_settings
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy.pool import NullPool

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

URL = get_settings().content_database_url
config.set_main_option("sqlalchemy.url", URL.replace("%", "%%"))


async def ensure_database() -> None:
    url = make_url(URL)
    kw = dict(user=url.username, password=url.password, host=url.host, port=url.port or 5432)
    try:
        conn = await asyncpg.connect(database=url.database, **kw)
    except asyncpg.InvalidCatalogNameError:
        conn = await asyncpg.connect(database="postgres", **kw)
        try:
            await conn.execute(f'CREATE DATABASE "{url.database}"')
            print(f"content-service: created database {url.database}", file=sys.stderr)
        finally:
            await conn.close()
        return
    await conn.close()


def do_run_migrations(connection) -> None:
    context.configure(connection=connection, target_metadata=None,
                      version_table="alembic_version_content")
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    await ensure_database()
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.", poolclass=NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


if not URL:
    print("content-service: CONTENT_DATABASE_URL is not set; no content bank to migrate", file=sys.stderr)
else:
    asyncio.run(run_async_migrations())
