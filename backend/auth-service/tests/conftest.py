"""Test fixtures: in-memory fakes so the suite runs with no Postgres/Redis.

The fakes implement just enough of the repository / Redis surface that the
service + route logic exercises. Security-critical behavior (rotation, reuse
detection, OTP expiry) is tested against these.
"""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass, field
from datetime import datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402


@dataclass
class FakeUser:
    email: str
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    hashed_password: str | None = None
    full_name: str | None = None
    phone: str | None = None
    is_active: bool = True
    is_verified: bool = False
    is_superadmin: bool = False
    auth_provider: str = "local"
    # The school that issued this login (app/login_owner.py); None = platform.
    managed_by_school_id: uuid.UUID | None = None
    # Authenticator (app/services/two_factor.py).
    totp_secret: str | None = None
    totp_enabled_at: datetime | None = None
    totp_last_step: int | None = None


@dataclass
class FakeRefresh:
    jti: str
    user_id: uuid.UUID
    expires_at: datetime
    revoked: bool = False
    replaced_by: str | None = None


class FakeUserRepo:
    def __init__(self) -> None:
        self.by_id: dict[uuid.UUID, FakeUser] = {}
        self.by_email: dict[str, FakeUser] = {}

    async def get_by_email(self, email: str) -> FakeUser | None:
        return self.by_email.get(email.lower())

    async def get_by_id(self, user_id) -> FakeUser | None:
        return self.by_id.get(uuid.UUID(str(user_id)))

    async def create(self, **kwargs) -> FakeUser:
        if kwargs.get("email"):
            kwargs["email"] = kwargs["email"].lower()
        user = FakeUser(**kwargs)
        self.by_id[user.id] = user
        self.by_email[user.email] = user
        return user

    async def claim_totp_step(self, user, step) -> bool:
        """The compare-and-set, on the stored row (not on ``user``, which may
        be a copy another request read earlier)."""
        row = self.by_id[uuid.UUID(str(user.id))]
        if row.totp_last_step is not None and row.totp_last_step >= step:
            return False
        row.totp_last_step = user.totp_last_step = step
        return True


class FakeRefreshRepo:
    def __init__(self) -> None:
        self.by_jti: dict[str, FakeRefresh] = {}

    async def add(self, *, jti, user_id, expires_at) -> FakeRefresh:
        t = FakeRefresh(jti=jti, user_id=user_id, expires_at=expires_at)
        self.by_jti[jti] = t
        return t

    async def get_by_jti(self, jti) -> FakeRefresh | None:
        return self.by_jti.get(jti)

    async def revoke(self, token, *, replaced_by=None) -> None:
        token.revoked = True
        token.replaced_by = replaced_by

    async def revoke_all_for_user(self, user_id) -> None:
        for t in self.by_jti.values():
            if t.user_id == user_id:
                t.revoked = True


class FakeRedis:
    """Minimal async Redis: get/set(ex)/delete/incr/decr/expire. No real TTL expiry."""

    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    async def get(self, k):
        return self.store.get(k)

    async def set(self, k, v, ex=None):
        self.store[k] = str(v)

    async def delete(self, *keys):
        for k in keys:
            self.store.pop(k, None)

    async def incr(self, k):
        val = int(self.store.get(k, "0")) + 1
        self.store[k] = str(val)
        return val

    async def decr(self, k):
        val = int(self.store.get(k, "0")) - 1
        self.store[k] = str(val)
        return val

    async def expire(self, k, ttl):
        return True

    async def ttl(self, k):
        return 60


@pytest.fixture
def user_repo() -> FakeUserRepo:
    return FakeUserRepo()


@pytest.fixture
def refresh_repo() -> FakeRefreshRepo:
    return FakeRefreshRepo()


@pytest.fixture
def redis() -> FakeRedis:
    return FakeRedis()
