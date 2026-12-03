"""Async Alembic environment for analytics-service."""

import asyncio
from logging.config import fileConfig

from alembic import context

# Import models so they register on Base.metadata for autogenerate.
from app import models  # noqa: F401
from app.settings import get_settings
from skolar_common.database import Base
from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy.pool import NullPool

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Migrations run as a privileged migration role (env var), NOT the RLS-bound app role.
config.set_main_option("sqlalchemy.url", get_settings().database_url)

target_metadata = Base.metadata


def do_run_migrations(connection) -> None:
    # Own version table — see note in auth-service env.py (shared DB, per-service history).
    context.configure(connection=connection, target_metadata=target_metadata,
                      compare_type=True, version_table="alembic_version_analytics")
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


run_migrations_online()
