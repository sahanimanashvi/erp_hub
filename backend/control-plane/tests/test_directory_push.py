"""refs SA-007: saving a school's subscription never changes its status.

A school's status comes UP from its server (directory.sync); the directory's
copy is only as fresh as the last sync. push() used to send that copy with
every plan or subscription save, so a "Save and send" on QA Test School put a
day-old "archived" over the live school, and with it an AI policy that said
"The school is archived.". Now the status goes down only when a super admin
sets it in that request, and the server's answer corrects a stale copy.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import directory  # noqa: E402
from app.api.routes import admin  # noqa: E402
from app.models import CpSchool, Deployment, Plan  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

PLAN = SimpleNamespace(
    code="enterprise", name="ERP + Smart Board + AI Tutor", active=True, modules=None,
    ai_enabled=True, ai_features=[],
    ai_monthly_tokens=0, ai_user_monthly_tokens=0, ai_trial_chats=0,
)
DEPLOYMENT = SimpleNamespace(id=uuid.uuid4(), code="primary")
SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)


def _school(status: str) -> SimpleNamespace:
    return SimpleNamespace(
        school_id=uuid.uuid4(), deployment_id=DEPLOYMENT.id, slug="qa-test-school-20261023",
        name="QA Test School", status=status, plan_code="enterprise",
        subscription_status="active", period_start=None, period_end=None,
        ai_enabled_override=None, ai_monthly_tokens_override=None,
        ai_user_monthly_tokens_override=None, notes=None, pushed_at=None, push_error=None,
    )


class _DB:
    def __init__(self, school):
        self.school = school

    async def get(self, model, key):
        return {Deployment: DEPLOYMENT, Plan: PLAN, CpSchool: self.school}.get(model)

    async def flush(self):
        return None


class _Server:
    """The school's own server: applies what it is sent, answers with the school."""

    def __init__(self, status: str):
        self.school = {"status": status, "plan": "enterprise", "ai_policy": None}
        self.sent: list[dict] = []

    async def call(self, d, method, path, *, actor=None, json=None):
        self.sent.append(json)
        self.school.update({k: v for k, v in json.items() if v is not None})
        return dict(self.school)


@pytest.fixture
def live(monkeypatch):
    """QA Test School as its server has it: active."""
    server = _Server("active")

    async def _out(db, s, usage=None):
        return s

    monkeypatch.setattr(directory.cells, "call", server.call)
    monkeypatch.setattr(admin, "_school_out", _out)
    monkeypatch.setattr(admin, "actor", lambda p: {"user_id": p.user_id})
    return server


def _save_term():
    # SA-007 step 4-7: Enterprise, active, a year's term, AI as the plan, the note.
    return admin.SchoolPatch(
        plan_code="enterprise", subscription_status="active",
        period_start="2026-10-24", period_end="2027-10-24", ai_enabled_override=None,
        ai_monthly_tokens_override=None, ai_user_monthly_tokens_override=None,
        notes="QA test tenant - archive after testing",
    )


async def test_sa007_saving_the_term_keeps_a_live_school_live(live):
    # The directory last synced this school as archived; it is live on its server.
    s = _school(status="archived")
    await admin.update_school(str(s.school_id), _save_term(), principal=SUPER, db=_DB(s))
    assert all("status" not in body for body in live.sent)
    assert live.school["status"] == "active"
    assert live.school["ai_policy"]["enabled"] is True
    # The row now says what the server said.
    assert s.status == "active"
    assert s.push_error is None


async def test_sa007_an_up_to_date_copy_is_one_call(live):
    s = _school(status="active")
    await admin.update_school(str(s.school_id), _save_term(), principal=SUPER, db=_DB(s))
    assert len(live.sent) == 1
    assert live.sent[0]["ai_policy"]["enabled"] is True


async def test_sa007_resend_and_plan_pushes_do_not_send_a_status(live):
    s = _school(status="archived")
    await admin.repush(str(s.school_id), principal=SUPER, db=_DB(s))
    await directory.push(_DB(s), s)
    assert all("status" not in body for body in live.sent)
    assert live.school["status"] == "active"
    assert live.school["ai_policy"]["enabled"] is True


async def test_sa007_a_status_the_super_admin_sets_is_sent(live):
    s = _school(status="active")
    await admin.update_school(
        str(s.school_id), admin.SchoolPatch(status="suspended"), principal=SUPER, db=_DB(s),
    )
    assert live.sent[0]["status"] == "suspended"
    assert live.school["status"] == "suspended"
    assert live.school["ai_policy"] == {**live.school["ai_policy"], "enabled": False,
                                        "reason": "The school is suspended."}
    assert s.status == "suspended"
