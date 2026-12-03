"""WEB-048 / WEB-057 / WEB-079: a lead that was kept is a lead received.

All three website forms (Book a Demo, the home-page booking section and the
/apps "Get notified" box) post to /api/leads. With no mail transport on the
server, every one of them showed "could not send" — although the lead had been
stored in marketing_leads, where the marketing page lists it. The visitor was
told to email us about a request we already had. Now only a lead that was
neither emailed nor stored is an error.
"""

from __future__ import annotations

import asyncio
import os

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from starlette.requests import Request  # noqa: E402

from app.api.routes import leads  # noqa: E402
from app.api.routes.leads import LeadIn  # noqa: E402


class _Db:
    def __init__(self, works: bool):
        self.works, self.added = works, []

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        if not self.works:
            raise RuntimeError("database down")


def _post(monkeypatch, *, emailed: bool, db_works: bool):
    async def fake_deliver(to, subject, body):
        return emailed

    conversions = []
    monkeypatch.setattr(leads, "_deliver", fake_deliver)
    monkeypatch.setattr(leads.meta_capi, "send_lead", lambda **kw: conversions.append(kw))
    leads._seen.clear()
    scope = {"type": "http", "method": "POST", "path": "/api/leads", "client": ("127.0.0.1", 1),
             "headers": [(b"x-forwarded-for", b"5.6.7.8")]}
    lead = LeadIn(name="QA TEST - ignore", email="qa@example.com", school="QA Test School",
                  message="QA test of the demo form")
    db = _Db(db_works)
    result = asyncio.run(leads.create_lead(lead, Request(scope), db))
    return result, db, conversions


def test_web_048_mail_off_but_lead_stored_is_received(monkeypatch):
    result, db, conversions = _post(monkeypatch, emailed=False, db_works=True)
    assert result == {"ok": True}
    assert len(db.added) == 1 and db.added[0].emailed is False
    assert len(conversions) == 1


def test_web_048_emailed_but_not_stored_is_still_received(monkeypatch):
    result, _, conversions = _post(monkeypatch, emailed=True, db_works=False)
    assert result == {"ok": True} and len(conversions) == 1


def test_web_048_a_lead_that_went_nowhere_is_an_error_and_no_conversion(monkeypatch):
    with pytest.raises(leads._NotDelivered):
        _post(monkeypatch, emailed=False, db_works=False)
