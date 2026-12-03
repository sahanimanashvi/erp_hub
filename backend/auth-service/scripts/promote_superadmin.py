"""Promote a user to platform SUPERADMIN by email.

Ops-only (no public endpoint exists for this by design). Usage inside the container:

    docker compose exec auth-service python -m scripts.promote_superadmin admin@example.com
"""

from __future__ import annotations

import asyncio
import sys

from app.settings import get_settings
from skolar_common.database import create_engine, create_session_factory
from sqlalchemy import text


async def main(email: str) -> int:
    settings = get_settings()
    engine = create_engine(settings.database_url)
    factory = create_session_factory(engine)
    async with factory() as session, session.begin():
        res = await session.execute(
            text("UPDATE users SET is_superadmin = true WHERE email = :e RETURNING id"),
            {"e": email.lower()},
        )
        row = res.first()
    await engine.dispose()
    if row is None:
        print(f"No user with email {email!r}")
        return 1
    print(f"Promoted {email} to superadmin (id={row[0]})")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: python -m scripts.promote_superadmin <email>")
        raise SystemExit(2)
    raise SystemExit(asyncio.run(main(sys.argv[1])))
