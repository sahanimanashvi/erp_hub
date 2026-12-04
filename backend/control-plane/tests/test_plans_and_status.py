"""Plans the console can delete and retire, honest plan-save results, and AI readiness.

* Saving a plan pushes it to every school on it; the count it could not reach
  used to be thrown away, so the console claimed every school had the change.
* Deleting a plan is refused while any school is on it, and the last plan is
  kept (a school synced in with an unknown plan is put on one).
* An inactive plan is retired: a school already on it keeps it, none moves onto it.
* /ai/status said "ready" when the default model was switched off, while the
  gateway refused every call.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import policy  # noqa: E402
from app.api.routes import admin, ai  # noqa: E402
from app.models import CpSchool, Plan  # noqa: E402
from skolar_common.exceptions import ConflictError, ValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)


def _plan(code="premium", name="ERP + Smart Board AI", active=True):
    return SimpleNamespace(
        code=code, name=name, description=None, price_monthly=0, price_per_student=False,
        # -1, not 0: "no limit" is explicit now (migration 0005); 0 is refused.
        currency="INR", ai_enabled=True, ai_features=[], ai_monthly_tokens=-1,
        ai_user_monthly_tokens=-1, ai_trial_chats=0, modules=None, active=active, sort=0,
    )


def _school(plan_code="premium"):
    return SimpleNamespace(
        school_id=uuid.uuid4(), plan_code=plan_code, subscription_status="active",
        status="active", period_start=None, period_end=None, ai_enabled_override=None,
        ai_monthly_tokens_override=None, ai_user_monthly_tokens_override=None,
    )


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)


class _DB:
    """Just enough of a session: plans by code, schools, and the counts asked for."""

    def __init__(self, plans, schools=()):
        self.plans = {p.code: p for p in plans}
        self.schools = list(schools)
        self.deleted = []

    async def get(self, model, key):
        if model is Plan:
            return self.plans.get(key)
        if model is CpSchool:
            return next((s for s in self.schools if s.school_id == key), None)
        return None

    async def scalar(self, q):
        # The only counts these routes ask for: schools on a plan, other plans.
        sql = str(q.compile(compile_kwargs={"literal_binds": True}))
        code = sql.rsplit("'", 2)[-2]
        if "cp_schools" in sql:
            return sum(1 for s in self.schools if s.plan_code == code)
        return sum(1 for c in self.plans if c != code)

    async def execute(self, q):
        return _Rows(self.schools)

    def add(self, obj):
        self.plans[obj.code] = obj

    async def delete(self, obj):
        self.deleted.append(obj.code)
        self.plans.pop(obj.code, None)

    async def flush(self):
        return None


@pytest.fixture(autouse=True)
def _no_audit(monkeypatch):
    monkeypatch.setattr(admin, "actor", lambda p: {"user_id": p.user_id})


# ─── saving a plan says how many schools it reached ─────────────────────────
async def test_saving_a_plan_reports_the_schools_it_could_not_reach(monkeypatch):
    up, down = _school(), _school()
    db = _DB([_plan()], [up, down])

    async def push(_db, s, *, actor=None, status=None):
        return s is up

    monkeypatch.setattr(admin.directory, "push", push)
    body = admin.PlanIO(**vars(_plan()))
    out = await admin.save_plan("premium", body, principal=SUPER, db=db)
    assert out.push_failed == 1
    assert out.schools == 2


async def test_a_plan_every_server_took_reports_none_failed(monkeypatch):
    db = _DB([_plan()], [_school()])

    async def push(_db, s, *, actor=None, status=None):
        return True

    monkeypatch.setattr(admin.directory, "push", push)
    body = admin.PlanIO(**vars(_plan()))
    out = await admin.save_plan("premium", body, principal=SUPER, db=db)
    assert out.push_failed == 0


# ─── deleting a plan ─────────────────────────────────────────────────────────
async def test_a_plan_with_schools_on_it_is_not_deleted():
    db = _DB([_plan(), _plan("qa-test", "QA test plan")], [_school("qa-test")])
    with pytest.raises(ConflictError) as e:
        await admin.delete_plan("qa-test", db=db)
    assert "1 school is on QA test plan" in str(e.value)
    assert db.deleted == []


async def test_an_unused_plan_is_deleted():
    db = _DB([_plan(), _plan("qa-test", "QA test plan")], [_school("premium")])
    await admin.delete_plan("qa-test", db=db)
    assert db.deleted == ["qa-test"]


async def test_the_last_plan_is_kept():
    db = _DB([_plan()])
    with pytest.raises(ConflictError):
        await admin.delete_plan("premium", db=db)
    assert db.deleted == []


# ─── an inactive plan is retired ─────────────────────────────────────────────
async def test_no_school_moves_onto_an_inactive_plan(monkeypatch):
    s = _school("premium")
    db = _DB([_plan(), _plan("qa-test", "QA test plan", active=False)], [s])
    with pytest.raises(ValidationError):
        await admin.update_school(
            str(s.school_id), admin.SchoolPatch(plan_code="qa-test"), principal=SUPER, db=db
        )
    assert s.plan_code == "premium"


async def test_a_school_already_on_an_inactive_plan_can_still_be_saved(monkeypatch):
    s = _school("qa-test")
    db = _DB([_plan(), _plan("qa-test", "QA test plan", active=False)], [s])

    async def push(*a, **k):
        return True

    async def out(_db, school, usage=None, paid=None):
        return school

    monkeypatch.setattr(admin.directory, "push", push)
    monkeypatch.setattr(admin, "_school_out", out)
    await admin.update_school(
        str(s.school_id),
        admin.SchoolPatch(plan_code="qa-test", ai_enabled_override=True),
        principal=SUPER,
        db=db,
    )
    assert s.plan_code == "qa-test" and s.ai_enabled_override is True


# ─── why AI is off ───────────────────────────────────────────────────────────
def test_ai_switched_off_for_one_school_does_not_blame_the_plan():
    off = policy.effective(
        plan=_plan(), school=SimpleNamespace(**{**vars(_school()), "ai_enabled_override": False})
    )
    assert not off.enabled and off.reason == "AI is switched off for this school."
    not_in_plan = policy.effective(
        plan=SimpleNamespace(**{**vars(_plan()), "ai_enabled": False}), school=_school()
    )
    assert not_in_plan.reason == "AI is not included in this school's plan."


def test_ai_switched_on_for_a_lapsed_school_stays_off_and_says_why():
    from datetime import date

    s = SimpleNamespace(
        **{**vars(_school()), "ai_enabled_override": True, "period_end": date(2026, 1, 31)}
    )
    pol = policy.effective(plan=_plan(), school=s, today=date(2026, 12, 1))
    assert not pol.enabled and "ended on 31 Jan 2026" in pol.reason


# ─── is the gateway ready ────────────────────────────────────────────────────
def _model(label, provider="openai", enabled=True):
    return SimpleNamespace(label=label, provider=provider, enabled=enabled)


ROUTE = SimpleNamespace(primary_model_id="x", fallback_model_id=None)


def has_openai(p):
    return p == "openai"


def test_a_switched_on_default_with_a_key_is_ready():
    r = ai._readiness(ROUTE, _model("GPT-4o"), None, has_openai)
    assert r["ready"] is True and r["reason"] is None and r["default_model"] == "GPT-4o"


def test_a_switched_off_default_is_not_ready():
    r = ai._readiness(ROUTE, _model("GPT-4o", enabled=False), None, has_openai)
    assert r["ready"] is False
    assert "GPT-4o, is switched off" in r["reason"]


def test_a_switched_off_default_with_a_live_fallback_is_ready_and_says_so():
    r = ai._readiness(
        ROUTE, _model("GPT-4o", enabled=False), _model("Gemini", "gemini"), lambda p: True
    )
    assert r["ready"] is True and r["default_model"] == "Gemini"
    assert "calls go to its fallback, Gemini" in r["reason"]


def test_the_fallback_needs_its_own_key():
    r = ai._readiness(
        ROUTE, _model("GPT-4o", enabled=False), _model("Gemini", "gemini"), has_openai
    )
    assert r["ready"] is False and r["reason"] == "No gemini API key is set."


def test_both_switched_off_is_not_ready():
    r = ai._readiness(
        ROUTE, _model("GPT-4o", enabled=False), _model("Gemini", "gemini", enabled=False),
        lambda p: True,
    )
    assert r["ready"] is False and "and so is its fallback" in r["reason"]


def test_no_default_route_is_not_ready():
    assert ai._readiness(None, None, None, has_openai)["ready"] is False


async def test_the_status_route_reads_the_default_route_and_its_models(monkeypatch):
    from app.models import AiModel, AiRoute

    primary, fallback = _model("GPT-4o", enabled=False), _model("Gemini", "gemini")
    route = SimpleNamespace(primary_model_id="p", fallback_model_id="f")

    class _AiDB:
        async def get(self, model, key):
            if model is AiRoute:
                return route
            if model is AiModel:
                return {"p": primary, "f": fallback}[key]
            return None

    async def provider_key(_db, p):
        return ("sk-test" if p == "gemini" else None), ""

    monkeypatch.setattr(ai, "provider_key", provider_key)
    r = await ai.ai_status(db=_AiDB())
    assert r["ready"] is True and r["default_model"] == "Gemini"
    assert "cell_secret_set" in r


async def test_no_new_school_is_provisioned_onto_an_inactive_plan(monkeypatch):
    from app.models import Deployment

    db = _DB([_plan(), _plan("qa-test", "QA test plan", active=False)])
    dep = SimpleNamespace(id=uuid.uuid4(), code="primary", status="active", kind="shared")
    plans_get = db.get

    async def get(model, key):
        return dep if model is Deployment else await plans_get(model, key)

    db.get = get

    async def must_not_call(*a, **k):
        raise AssertionError("the school server was asked to create the school")

    monkeypatch.setattr(admin.cells, "call", must_not_call)
    body = admin.ProvisionIn(
        deployment_id=str(dep.id), plan_code="qa-test", school={"slug": "x"}, admin={}
    )
    with pytest.raises(ValidationError):
        await admin.provision(body, principal=SUPER, db=db)
