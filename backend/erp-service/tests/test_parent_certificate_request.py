"""Parent BUG-113: a parent can ask the office for a certificate for their child."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ValidationError  # noqa: E402

from app.api.routes import people  # noqa: E402


def test_what_a_family_may_ask_for():
    assert {"bonafide", "character", "study"} <= people.FAMILY_CERT_TYPES
    assert "transfer" not in people.FAMILY_CERT_TYPES and "migration" not in people.FAMILY_CERT_TYPES


def test_a_transfer_certificate_is_not_requested_here():
    body = people.CertificateRequestIn(cert_type="transfer", purpose="Moving city")
    with pytest.raises(ValidationError):
        asyncio.run(people.request_child_certificate("c", body, principal=NS(user_id=uuid.uuid4()), db=None))


class _Res:
    def __init__(self, row):
        self.row = row

    def first(self):
        return self.row


class _DB:
    def __init__(self, *rows):
        self.rows = list(rows)

    async def execute(self, *_a, **_k):
        return _Res(self.rows.pop(0))


def test_one_open_request_per_kind(monkeypatch):
    async def owned(*_a, **_k):
        return NS(id=uuid.uuid4(), section_id=None)

    monkeypatch.setattr(people, "_owned_child", owned)
    body = people.CertificateRequestIn(cert_type="bonafide", purpose="Bank account")
    with pytest.raises(ValidationError):
        asyncio.run(people.request_child_certificate("c", body, principal=NS(user_id=uuid.uuid4()), db=_DB((1,))))


def test_verification_names_the_school_as_issued():
    """Parent BUG-105, BUG-109: a certificate is a record of the name it was issued under."""
    from app.api.routes.documents import issued_under

    assert issued_under("Faltu Public School", "Dev Public School") == "Faltu Public School (now Dev Public School)"
    assert issued_under("Dev Public School", "dev public school") == "Dev Public School"
    assert issued_under(None, "Dev Public School") == "Dev Public School"
