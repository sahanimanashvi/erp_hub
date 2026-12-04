"""Security regression: a "Log in as" session can't register a handset.

Registering a push token ties the handset to the signed-in user. From a
principal's "Log in as" session it tied the principal's phone to the teacher,
and it kept receiving the teacher's notifications after the 30 minutes were up.
"""

from __future__ import annotations

import asyncio
import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common import push  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import notifications  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _teacher(**kw) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.TEACHER,
                     permissions=frozenset(ROLE_PERMISSIONS[Role.TEACHER]), **kw)


@pytest.fixture
def registered(monkeypatch):
    seen: list[dict] = []

    async def register(_db, **kw):
        seen.append(kw)

    monkeypatch.setattr(push, "register", register)
    return seen


def _body():
    return notifications.DeviceTokenIn(token="ExponentPushToken[abc]", platform="android")


def test_a_login_as_session_cannot_register_a_handset(registered):
    with pytest.raises(ForbiddenError):
        asyncio.run(notifications.register_device(
            _body(), principal=_teacher(impersonator=str(uuid.uuid4())), db=None))
    assert registered == []


def test_the_user_s_own_session_registers_it(registered):
    me = _teacher()
    asyncio.run(notifications.register_device(_body(), principal=me, db=None))
    assert [r["user_id"] for r in registered] == [me.user_id]
