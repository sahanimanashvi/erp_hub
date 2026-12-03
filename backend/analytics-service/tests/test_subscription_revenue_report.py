"""Subscription & Revenue reports read what schools really pay the platform.

They used to price every school at a hardcoded ₹4,900 / 12,900 / 29,900 by plan
name, count trials as paying and call the result "representative". Now they read
the control plane's /api/cp/revenue (plan prices + the SchoolPayment ledger).
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.reports import engine  # noqa: E402
from app.reports.catalog import REPORTS, get_report  # noqa: E402


def _school(name, plan, sub="active", *, price=0, pay="paid", status="active", **kw):
    return {
        "school_id": name.lower(), "name": name, "slug": name.lower(), "status": status,
        "plan_code": plan, "plan_name": plan.title(), "price_per_student": False, "students": 0,
        "currency": "INR", "monthly_price": price, "subscription_status": sub,
        "period_end": kw.get("end", "2027-06-01"), "days_left": 100, "payment_status": pay,
        "last_paid_on": None, "last_paid_amount": None,
        "counts_in_mrr": status != "archived" and sub in ("active", "past_due"),
        "amount_due": price if pay == "overdue" else 0,
        "expiring": kw.get("expiring", False), "expired": kw.get("expired", False),
    }


REVENUE = {
    "plans": [
        {"code": "basic", "name": "Basic", "active": True, "price_monthly": 500_000,
         "price_per_student": False, "currency": "INR", "schools": 2, "paid": 1, "trial": 1,
         "mrr": 500_000},
        {"code": "premium", "name": "Premium", "active": True, "price_monthly": 1_000_000,
         "price_per_student": False, "currency": "INR", "schools": 2, "paid": 2, "trial": 0,
         "mrr": 2_000_000},
        {"code": "enterprise", "name": "Enterprise", "active": True, "price_monthly": 3_000_000,
         "price_per_student": False, "currency": "INR", "schools": 0, "paid": 0, "trial": 0,
         "mrr": 0},
    ],
    "schools": [
        _school("Alpha", "basic", price=500_000),
        _school("Bravo", "basic", "trialing", price=500_000, pay="trial", expiring=True),
        _school("Charlie", "premium", price=1_000_000, pay="overdue", expired=True),
        _school("Delta", "premium", "past_due", price=1_000_000, pay="overdue"),
        _school("Gone", "premium", price=1_000_000, status="archived"),
    ],
    "totals": {},
}

calls: list[str] = []


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    calls.clear()

    async def fake_get(client, url, token, params=None):
        calls.append(url)
        return REVENUE if url.endswith("/api/cp/revenue") else None

    monkeypatch.setattr(engine, "_get", fake_get)


class _Settings:
    tenancy_service_url = erp_service_url = lms_service_url = "http://x"
    payment_service_url = comm_service_url = "http://x"


async def _run(key: str, filters: dict | None = None) -> dict:
    report = get_report(key)
    return await engine.generate(None, _Settings(), report=report, token="t", school_id=None,
                                 filters=filters or {}, generated_by="superadmin")


def _cards(result: dict) -> dict:
    return {c["label"]: (c["value"], c["note"]) for c in result["summary"]}


async def test_mrr_is_real_plan_prices_for_paying_schools_and_never_trials():
    out = await _run("subscription.plan_wise")
    cards = _cards(out)
    # Alpha 5,000 + Charlie 10,000 + Delta 10,000 (past due is still a customer);
    # Bravo is on trial and Gone is archived.
    assert cards["MRR"][0] == "₹25,000"
    assert cards["ARR"][0] == "₹300,000"
    assert cards["Paying Schools"][0] == 3
    assert cards["On Trial"][0] == 1
    assert out["live"] is True
    assert "representative" not in str(out)
    assert calls == ["http://x/api/cp/revenue"]


async def test_plan_wise_lists_every_plan_with_paid_and_trial_apart():
    rows = {r["plan"]: r for r in (await _run("subscription.plan_wise"))["rows"]}
    assert set(rows) == {"Basic", "Premium", "Enterprise"}
    assert (rows["Basic"]["paid"], rows["Basic"]["trial"]) == (1, 1)
    assert rows["Premium"]["schools"] == 2  # the archived school is not counted
    assert rows["Enterprise"]["schools"] == 0


async def test_each_report_lists_its_own_schools():
    async def names(key: str) -> list[str]:
        return sorted(r["name"] for r in (await _run(key))["rows"])

    assert await names("subscription.trial_ending") == ["Bravo"]
    assert await names("subscription.renewal_due") == ["Bravo", "Charlie"]
    assert await names("subscription.payment_failed") == ["Charlie", "Delta"]
    assert await names("subscription.churn_risk") == ["Charlie", "Delta"]


async def test_a_plan_filter_narrows_the_money_too():
    cards = _cards(await _run("subscription.mrr", {"plan": "basic"}))
    assert cards["MRR"][0] == "₹5,000"


async def test_no_plan_history_means_upgrades_are_not_recorded():
    out = await _run("subscription.upgrade_downgrade")
    assert out["live"] is False


async def test_control_plane_down_is_said_not_zeroed(monkeypatch):
    async def down(client, url, token, params=None):
        return None

    monkeypatch.setattr(engine, "_get", down)
    out = await _run("subscription.mrr")
    assert out["live"] is False
    assert all(c["value"] == "—" for c in out["summary"])


async def test_every_subscription_report_has_its_own_body():
    keys = [r.key for r in REPORTS if r.category == "subscription_revenue"]
    bodies = {}
    for k in keys:
        out = await _run(k)
        body = repr((out["summary"], out["charts"], out["columns"], out["rows"]))
        assert body not in bodies, f"{k} repeats {bodies.get(body)}"
        bodies[body] = k
