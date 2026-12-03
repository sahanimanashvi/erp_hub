"""Tenancy test fixtures — in-memory fakes (RLS itself is verified live)."""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass, field

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402


@dataclass
class FakeSchool:
    name: str
    slug: str
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    status: str = "active"
    plan: str = "basic"
    institution_type: str = "school"


@dataclass
class FakeMembership:
    user_id: uuid.UUID
    school_id: uuid.UUID
    role: str
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    status: str = "active"


class FakeSchoolRepo:
    def __init__(self):
        self.by_id, self.by_slug = {}, {}

    async def create(self, *, name, slug, plan="basic", status="active",
                     phone=None, city=None, address=None, institution_type="school", board=None):
        s = FakeSchool(name=name, slug=slug, plan=plan, institution_type=institution_type)
        # The real record carries these; the double keeps them so a test can
        # assert a tenant was onboarded on trial rather than silently active.
        s.status = status
        s.phone, s.city, s.address, s.board = phone, city, address, board
        self.by_id[s.id] = s
        self.by_slug[slug] = s
        return s

    async def get(self, sid):
        return self.by_id.get(uuid.UUID(str(sid)))

    async def get_by_slug(self, slug):
        return self.by_slug.get(slug)

    async def list_all(self):
        return list(self.by_id.values())


class FakeMembershipRepo:
    def __init__(self):
        self.items: dict[uuid.UUID, FakeMembership] = {}

    async def create(self, *, user_id, school_id, role):
        m = FakeMembership(user_id=user_id, school_id=school_id, role=role)
        self.items[m.id] = m
        return m

    async def get(self, mid):
        return self.items.get(uuid.UUID(str(mid)))

    async def get_for_user_school(self, *, user_id, school_id, role=None):
        # `role` mirrors the real repository: a user may hold several roles in
        # one school, so a context switch names the one it wants.
        for m in self.items.values():
            if m.user_id == user_id and m.school_id == school_id:
                if role is None or m.role == role:
                    return m
        return None

    async def list_for_school(self, school_id):
        sid = uuid.UUID(str(school_id))
        return [m for m in self.items.values() if m.school_id == sid]

    async def list_for_user(self, user_id):
        uid = uuid.UUID(str(user_id))
        return [m for m in self.items.values() if m.user_id == uid]

    async def delete(self, m):
        self.items.pop(m.id, None)


class FakeAuthClient:
    def __init__(self, email_to_id: dict[str, str] | None = None):
        self.map = email_to_id or {}

    async def get_user_id_by_email(self, email):
        from skolar_common.exceptions import NotFoundError
        if email not in self.map:
            raise NotFoundError("no user")
        return self.map[email]


@pytest.fixture
def schools():
    return FakeSchoolRepo()


@pytest.fixture
def memberships():
    return FakeMembershipRepo()
