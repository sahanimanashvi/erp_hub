"""SAI-090: a student over their monthly AI allowance is told so - the server's
"You have used your AI allowance for this month" - not "Try again"."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "tutor" / "page.tsx").read_text(encoding="utf-8")
POLICY = (ERP / "backend" / "ai-service" / "app" / "school_policy.py").read_text(encoding="utf-8")


def test_an_ai_policy_refusal_is_shown_as_worded() -> None:
    assert 'e instanceof ApiClientError && e.error.code.startsWith("ai_") && e.message ? e.message : TRY_AGAIN' in PAGE
    assert "{failure}</p>" in PAGE


def test_the_allowance_refusal_is_an_ai_code() -> None:
    assert 'return 429, "ai_user_token_limit", "You have used your AI allowance for this month."' in POLICY
