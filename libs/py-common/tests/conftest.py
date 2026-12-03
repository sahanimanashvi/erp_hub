"""Shared fixtures for py-common tests."""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402


class FakeRedis:
    def __init__(self):
        self.store: dict[str, int] = {}

    async def incr(self, k):
        self.store[k] = self.store.get(k, 0) + 1
        return self.store[k]

    async def expire(self, k, ttl):
        return True

    async def ttl(self, k):
        return 42


@pytest.fixture
def fake_redis():
    return FakeRedis()
