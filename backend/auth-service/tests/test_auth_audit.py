"""Sign-ins leave a trace.

The platform audit trail captured administrative actions and nothing else, so an
investigation could see a tenant being archived but never who signed in to do
it — and a password-guessing run against the only account able to reach the
super-admin console left no record at all. These tests pin the shape of what is
written, and, just as importantly, what is not.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import json  # noqa: E402

import pytest  # noqa: E402
from app.services.audit import client_ip, record_auth_event  # noqa: E402


class _Headers(dict):
    def get(self, key, default=None):
        return super().get(key.lower(), default)


class _Client:
    def __init__(self, host):
        self.host = host


class _Request:
    def __init__(self, headers=None, host="10.0.0.9"):
        self.headers = _Headers({k.lower(): v for k, v in (headers or {}).items()})
        self.client = _Client(host) if host else None


class _Session:
    def __init__(self, fail=False):
        self.rows = []
        self.fail = fail

    async def execute(self, _stmt, params):
        if self.fail:
            raise RuntimeError("database is gone")
        self.rows.append(params)


@pytest.mark.asyncio
async def test_a_successful_sign_in_is_recorded_against_the_person():
    s = _Session()
    await record_auth_event(
        s, action="auth.login", email="Head@School.EDU", user_id="u-1",
        request=_Request({"User-Agent": "Chrome"}), detail={"superadmin": True},
    )
    (row,) = s.rows
    assert row["action"] == "auth.login"
    assert row["actor_email"] == "head@school.edu"     # normalised, so search works
    assert row["actor_user_id"] == "u-1"
    detail = json.loads(row["detail"])
    assert detail["ip"] == "10.0.0.9"
    assert detail["user_agent"] == "Chrome"
    assert detail["superadmin"] is True


@pytest.mark.asyncio
async def test_a_failed_sign_in_records_the_address_tried_and_nothing_more():
    """The login endpoint answers a wrong password and an unknown address
    identically on purpose. The audit trail must not become the enumeration
    oracle the API refuses to be — so a failure records what was tried and says
    nothing about whether it exists."""
    s = _Session()
    await record_auth_event(
        s, action="auth.login_failed", email="nobody@example.com", request=_Request(),
    )
    (row,) = s.rows
    assert row["action"] == "auth.login_failed"
    assert row["actor_email"] == "nobody@example.com"
    assert row["actor_user_id"] is None                # we do not say who, or whether
    assert "exists" not in row["detail"]


@pytest.mark.asyncio
async def test_no_credential_ever_reaches_the_log():
    s = _Session()
    await record_auth_event(
        s, action="auth.login_failed", email="a@b.com", request=_Request(),
        detail={"attempt": 3},
    )
    blob = json.dumps(s.rows[0]).lower()
    for forbidden in ("password", "hash", "token", "secret"):
        assert forbidden not in blob


@pytest.mark.asyncio
async def test_an_audit_failure_never_breaks_a_sign_in():
    """A row that cannot be written is a monitoring problem. Turning it into a
    500 would mean an audit-table outage locks everyone out of the platform."""
    s = _Session(fail=True)
    await record_auth_event(s, action="auth.login", email="a@b.com", request=_Request())
    assert s.rows == []          # nothing written, and no exception escaped


def test_the_client_ip_prefers_what_the_edge_forwarded():
    # X-Forwarded-For is client, proxy, proxy… — the first entry is the caller.
    assert client_ip(_Request({"X-Forwarded-For": "203.0.113.7, 10.1.1.1"})) == "203.0.113.7"


def test_the_client_ip_falls_back_to_the_socket():
    assert client_ip(_Request(host="198.51.100.4")) == "198.51.100.4"


def test_a_request_with_no_client_at_all_is_not_an_error():
    assert client_ip(_Request(host=None)) is None
    assert client_ip(None) is None
