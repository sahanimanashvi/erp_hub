"""Parent BUG-084: stop-change and stop-transport requests, filed by the family,
decided by the office."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import transport_requests as tr  # noqa: E402

TODAY = date(2026, 11, 16)


def test_request_dates():
    assert tr.request_dates_problem(TODAY, TODAY) is None
    assert "today" in tr.request_dates_problem(date(2026, 11, 15), TODAY)
    assert "three months" in tr.request_dates_problem(date(2027, 3, 1), TODAY)


class _Res:
    def __init__(self, v):
        self.v = v

    def scalar_one_or_none(self):
        return self.v


class _DB:
    def __init__(self, *vals):
        self.vals = list(vals)
        self.committed = False

    async def execute(self, *_a, **_k):
        return _Res(self.vals.pop(0) if self.vals else None)

    async def commit(self):
        self.committed = True


def _row(kind="change_stop", status="pending"):
    sid = str(uuid.uuid4())
    return NS(id=uuid.uuid4(), created_at=None, data={
        "student_id": sid, "student_name": "Akash", "kind": kind, "new_stop": "MG Road", "status": status})


def _quiet(monkeypatch):
    async def nobody(*_a, **_k):
        return []

    monkeypatch.setattr(tr, "guardians_of_student", nobody)
    monkeypatch.setattr(tr, "active_school_id", lambda p: "s")


def test_approving_a_stop_change_moves_the_stop(monkeypatch):
    _quiet(monkeypatch)
    row = _row()
    assign = NS(route_id=uuid.uuid4(), stop_name="Green Park")
    route = NS(stops=[{"name": "Green Park"}, {"name": "MG Road"}])
    db = _DB(row, assign, route)
    out = asyncio.run(tr.decide(str(row.id), tr.TransportDecisionIn(status="approved"), principal=NS(user_id=uuid.uuid4()), db=db))
    assert assign.stop_name == "MG Road" and out["status"] == "approved" and db.committed


def test_a_decided_request_stays_decided(monkeypatch):
    _quiet(monkeypatch)
    row = _row(status="declined")
    with pytest.raises(AppError):
        asyncio.run(tr.decide(str(row.id), tr.TransportDecisionIn(status="approved"), principal=NS(user_id=uuid.uuid4()), db=_DB(row)))
