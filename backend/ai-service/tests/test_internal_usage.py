"""refs RPT-105: a student's questions in the Skolar AI app reach this ledger.

The principal's AI Tutor page counts ai_usage rows. The Skolar AI app meters
its own calls in its own database, so S1's three tutor questions there left the
page at zero. It now posts each call to /api/ai/internal/usage.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.deps import get_governor  # noqa: E402
from app.governor import Governor  # noqa: E402
from app.main import app  # noqa: E402
from app.settings import get_settings  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

SCHOOL = str(uuid.uuid4())
S1 = str(uuid.uuid4())


@pytest.fixture
def ledger():
    rows: list[dict] = []

    async def record(**row):
        rows.append(row)

    gov = Governor(settings=get_settings(), redis=None, record=record)
    app.dependency_overrides[get_governor] = lambda: gov
    yield rows
    app.dependency_overrides.pop(get_governor, None)


def _post(body, token=None):
    headers = {"X-Internal-Token": token} if token else {}
    return TestClient(app, raise_server_exceptions=False).post(
        "/api/ai/internal/usage", json=body, headers=headers)


def _answer(**over):
    return {"school_id": SCHOOL, "actor_id": S1, "feature": "tutor_answer",
            "model": "gpt-4o-mini", "tokens_in": 900, "tokens_out": 250, **over}


def test_rpt105_three_questions_are_three_tutor_answers(ledger):
    token = get_settings().internal_service_token
    for _ in range(3):
        assert _post(_answer(), token).status_code == 204
    assert [(r["school_id"], r["actor_id"], r["feature"], r["status"]) for r in ledger] == [
        (SCHOOL, S1, "tutor_answer", "ok")] * 3
    assert ledger[0]["tokens_in"] == 900 and ledger[0]["tokens_out"] == 250
    # Skolar AI pays for and limits its own calls: no cost, its own provider here.
    assert {(r["provider"], r["cost_micros"]) for r in ledger} == {("skolar-ai", 0)}


def test_rpt105_a_content_bank_answer_is_marked_cached(ledger):
    token = get_settings().internal_service_token
    res = _post(_answer(model="bank", tokens_in=0, tokens_out=0, cached=True), token)
    assert res.status_code == 204
    assert ledger[0]["cached"] is True


def test_rpt105_a_row_that_was_not_written_is_an_error():
    async def broken(**row):
        raise RuntimeError("database is down")

    gov = Governor(settings=get_settings(), record=broken)
    app.dependency_overrides[get_governor] = lambda: gov
    try:
        assert _post(_answer(), get_settings().internal_service_token).status_code >= 500
    finally:
        app.dependency_overrides.pop(get_governor, None)


def test_rpt105_production_on_the_default_token_takes_no_writes(ledger, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "environment", "production")
    monkeypatch.setattr(s, "internal_service_token", "dev-internal-token-change-me")
    assert _post(_answer(), "dev-internal-token-change-me").status_code == 401
    assert ledger == []


async def test_rpt105_skolar_ai_tokens_use_no_allowance_here():
    from app import school_policy

    class Session:
        async def scalar(self, q):
            self.sql = str(q.compile(compile_kwargs={"literal_binds": True}))
            return 0

    db = Session()
    await school_policy.tokens_used(db, uuid.uuid4(), actor_id=S1)
    assert "ai_usage.provider != 'skolar-ai'" in db.sql


def test_rpt105_a_failed_call_is_ledgered_at_no_cost(ledger):
    token = get_settings().internal_service_token
    assert _post(_answer(status="error", error="TimeoutError"), token).status_code == 204
    assert ledger[0]["status"] == "error" and ledger[0]["cost_micros"] == 0


@pytest.mark.parametrize("token", [None, "wrong"])
def test_rpt105_only_a_service_with_the_internal_token_may_write(ledger, token):
    assert _post(_answer(), token).status_code == 401
    assert ledger == []


def test_rpt105_a_malformed_row_is_refused(ledger):
    token = get_settings().internal_service_token
    assert _post(_answer(school_id="not-a-school"), token).status_code == 422
    assert _post(_answer(feature="Tutor Answer!"), token).status_code == 422
    assert ledger == []
