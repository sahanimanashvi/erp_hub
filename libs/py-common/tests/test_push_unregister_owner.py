"""Security regression: signing out removes only the caller's own push token.

DELETE /api/comm/devices/{token} removed the token whoever it belonged to, so
any signed-in user who had a token could unhook another person's phone from
their notifications.
"""
from __future__ import annotations

import asyncio
from pathlib import Path

from skolar_common import push

ROOT = Path(__file__).resolve().parents[3]


class _DB:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    async def execute(self, stmt, params=None):
        self.calls.append((str(stmt), params))


def test_the_delete_names_the_owner() -> None:
    db = _DB()
    asyncio.run(push.unregister(db, token="tok-123456", user_id="u-1"))
    ((sql, params),) = db.calls
    assert "user_id" in sql and "token" in sql
    assert params == {"token": "tok-123456", "uid": "u-1"}


def test_the_route_passes_the_signed_in_user() -> None:
    path = ROOT / "backend/comm-service/app/api/routes/notifications.py"
    src = path.read_text(encoding="utf-8")
    assert "push.unregister(db, token=token, user_id=principal.user_id)" in src
