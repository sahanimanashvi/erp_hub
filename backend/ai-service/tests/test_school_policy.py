"""The school's AI policy as the portals read it: on or off, and which tools."""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import school_policy  # noqa: E402


def test_no_policy_means_everything_but_the_tutor_is_on():
    s = school_policy.summary(None)
    assert s["enabled"] is True and s["reason"] is None
    assert not s["allowed"]["tutor"]
    assert all(v for g, v in s["allowed"].items() if g != "tutor")


def test_no_policy_refuses_the_tutor_and_nothing_else():
    off = school_policy.refusal(None, "tutor.lesson")
    assert off is not None and off[1] == "ai_feature_not_in_plan" and "AI Tutor plan" in off[2]
    assert school_policy.refusal(None, "teacher.quiz") is None
    # The tutor's voice is its own group, not the tutor's.
    assert school_policy.refusal(None, "voice.tutor") is None


def test_a_plan_that_names_the_tutor_allows_it():
    assert school_policy.summary({"enabled": True, "features": []})["allowed"]["tutor"]
    assert school_policy.summary({"enabled": True, "features": ["tutor"]})["allowed"]["tutor"]
    assert not school_policy.summary({"enabled": True, "features": ["quiz"]})["allowed"]["tutor"]


def test_a_school_with_ai_off_gets_nothing_and_a_reason():
    s = school_policy.summary(
        {"enabled": False, "reason": "AI is not included in this school's plan."}
    )
    assert s["enabled"] is False and s["reason"] == "AI is not included in this school's plan."
    assert not any(s["allowed"].values())


def test_a_lapsed_term_is_off_without_a_push():
    s = school_policy.summary({"enabled": True, "ends_on": "2000-01-31"})
    assert s["enabled"] is False and "2000-01-31" in s["reason"]


def test_only_the_plans_features_are_allowed():
    s = school_policy.summary({"enabled": True, "features": ["assistant", "quiz"]})
    assert s["enabled"] is True
    assert s["allowed"]["quiz"] and s["allowed"]["assistant"]
    assert not s["allowed"]["grading"] and not s["allowed"]["board"]


def test_a_used_up_allowance_does_not_hide_the_tools():
    s = school_policy.summary({"enabled": True, "monthly_tokens": 10})
    assert s["enabled"] is True and all(s["allowed"].values())
