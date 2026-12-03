"""Async Alembic environment for auth-service."""

import asyncio
from logging.config import fileConfig

from alembic import context
from app import models  # noqa: F401  (register models on Base.metadata)
from app.settings import get_settings
from skolar_common.database import Base
from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy.pool import NullPool

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

config.set_main_option("sqlalchemy.url", get_settings().database_url)
target_metadata = Base.metadata


def do_run_migrations(connection) -> None:
    # Every service shares ONE database (required by the shared-schema RLS model),
    # so each service tracks its migrations in its OWN version table to avoid
    # clobbering the others' Alembic history.
    context.configure(connection=connection, target_metadata=target_metadata,
                      compare_type=True, version_table="alembic_version_auth")
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.", poolclass=NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


asyncio.run(run_async_migrations())
