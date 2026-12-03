"""What AI a school gets: plan, overrides, subscription, and the gateway's refusals."""

from __future__ import annotations

import os
from datetime import date
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import crypto, policy  # noqa: E402


def _plan(**kw):
    base = {
        "code": "premium",
        "ai_enabled": True,
        "ai_features": [],
        "ai_monthly_tokens": 0,
        "ai_user_monthly_tokens": 0,
        "ai_trial_chats": 0,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def _school(**kw):
    base = {
        "status": "active",
        "subscription_status": "active",
        "period_end": None,
        "ai_enabled_override": None,
        "ai_monthly_tokens_override": None,
        "ai_user_monthly_tokens_override": None,
    }
    base.update(kw)
    return SimpleNamespace(**base)


TODAY = date(2026, 9, 21)


def test_feature_names_map_to_plan_groups():
    assert policy.group_of("assistant:teacher") == "assistant"
    assert policy.group_of("teacher.quiz") == "quiz"
    assert policy.group_of("grading") == "grading"
    assert policy.group_of("notes.transcribe") == "notes"
    assert policy.group_of("board.lookup") == "board"
    assert policy.group_of("something_new") == "other"
    # The tutor's voice and pictures are their own groups, not the tutor's:
    # a plan can include the tutor and leave out what costs more.
    assert policy.group_of("tutor.lesson") == "tutor"
    assert policy.group_of("voice.tutor") == "voice"
    assert policy.group_of("images.tutor") == "images"


def test_the_plan_decides_and_an_override_wins():
    assert (
        policy.effective(plan=_plan(ai_enabled=False), school=_school(), today=TODAY).enabled
        is False
    )
    on = policy.effective(
        plan=_plan(ai_enabled=False), school=_school(ai_enabled_override=True), today=TODAY
    )
    assert on.enabled is True
    capped = policy.effective(
        plan=_plan(ai_monthly_tokens=1000),
        school=_school(ai_monthly_tokens_override=5),
        today=TODAY,
    )
    assert capped.monthly_tokens == 5


def test_suspension_and_a_lapsed_term_switch_ai_off_with_a_reason():
    s = policy.effective(plan=_plan(), school=_school(status="suspended"), today=TODAY)
    assert not s.enabled and "suspended" in s.reason
    lapsed = policy.effective(
        plan=_plan(), school=_school(period_end=date(2026, 9, 20)), today=TODAY
    )
    assert not lapsed.enabled and "ended on 20 Sep 2026" in lapsed.reason
    last_day = policy.effective(plan=_plan(), school=_school(period_end=TODAY), today=TODAY)
    assert last_day.enabled and last_day.as_push()["ends_on"] == "2026-09-21"


def test_refusals_in_order_of_what_the_person_can_do_about_them():
    pol = policy.effective(
        plan=_plan(ai_features=["assistant"], ai_monthly_tokens=100, ai_user_monthly_tokens=10),
        school=_school(),
        today=TODAY,
    )
    assert policy.refusal(pol, "quiz", school_used=0, user_used=0)[1] == "ai_feature_not_in_plan"
    assert policy.refusal(pol, "assistant", school_used=0, user_used=0) is None
    assert policy.refusal(pol, "assistant", school_used=100, user_used=0)[:2] == (
        429,
        "ai_token_limit",
    )
    assert policy.refusal(pol, "assistant", school_used=5, user_used=10)[1] == "ai_user_token_limit"
    off = policy.effective(plan=_plan(ai_enabled=False), school=_school(), today=TODAY)
    assert policy.refusal(off, "assistant", school_used=0, user_used=0)[0] == 403


def test_an_empty_feature_list_means_every_feature_including_future_ones():
    pol = policy.effective(plan=_plan(), school=_school(), today=TODAY)
    assert pol.allows("board") and pol.allows("other")


def test_cost_is_tokens_times_rate_in_microdollars():
    # 1M input at $2.50/M + 100k output at $10/M = $3.50
    assert policy.cost_micros(1_000_000, 100_000, 2.5, 10) == 3_500_000
    assert policy.cost_micros(500, 500, 0, 0) == 0


def test_secrets_round_trip_and_are_matched_by_hash():
    s = crypto.new_secret()
    assert crypto.decrypt(crypto.encrypt(s)) == s
    assert crypto.digest(s) == crypto.digest(s) and len(crypto.digest(s)) == 64
    assert crypto.decrypt("not-a-token") is None
