"""Unit tests: schema validation, pair canonicalization, serialization."""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.messages import _pair  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.models import Announcement  # noqa: E402
from app.schemas import AnnouncementCreate, MessageCreate  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def test_pair_is_canonical_regardless_of_order():
    assert _pair("a", "b") == ("a", "b")
    assert _pair("b", "a") == ("a", "b")  # sorted → same conversation for a pair


def test_announcement_audience_validation():
    with pytest.raises(ValidationError):
        AnnouncementCreate(title="Holiday", body="x", audience_type="section")
    a = AnnouncementCreate(title="Exam schedule", body="See attached", audience_type="role",
                           audience_value="student")
    assert a.audience_value == "student"


def test_announcement_title_min_length():
    with pytest.raises(ValidationError):
        AnnouncementCreate(title="H", body="x")


def test_message_body_bounds():
    with pytest.raises(ValidationError):
        MessageCreate(body="")
    assert MessageCreate(body="Hello there").body == "Hello there"


def test_orm_to_dict_stringifies_uuids():
    a = Announcement(id=uuid.uuid4(), school_id=uuid.uuid4(), author_id=uuid.uuid4(),
                     title="T", body="B", audience_type="school", is_pinned=False)
    d = orm_to_dict(a)
    assert isinstance(d["id"], str)
    assert isinstance(d["author_id"], str)
    assert d["audience_value"] is None
    assert d["title"] == "T"
