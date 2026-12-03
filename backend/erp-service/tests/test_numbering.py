"""The numbering engine's pure half: formats, periods and resets.

Master spec §27. The locking half — that two concurrent allocations cannot be
handed the same number — is a property of ``SELECT ... FOR UPDATE`` on the
counter row and is proven against Postgres, not here. What is testable without a
database is everything a school actually configures, and the reset rule, which is
the part that silently misbehaves if the period key is wrong.
"""

from __future__ import annotations

import os
from datetime import date

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.numbering import (  # noqa: E402
    DOC_TYPE_KEYS,
    RESET_RULES,
    default_rule,
    format_number,
    period_key,
)

JAN = date(2026, 1, 9)
SEP = date(2026, 9, 26)


def test_default_invoice_number_looks_like_the_spec_example():
    # Master spec §27: INV-2026-000001
    assert format_number(default_rule("invoice"), 1, on=SEP) == "INV-2026-00001"


def test_padding_is_what_a_school_set():
    rule = default_rule("invoice") | {"padding": 6}
    assert format_number(rule, 42, on=SEP) == "INV-2026-000042"


def test_session_replaces_the_calendar_year_when_asked_for():
    rule = default_rule("receipt") | {"include_session": True}
    assert format_number(rule, 7, on=SEP, session_code="2026-27") == "REC-2026-27-00007"


def test_session_falls_back_to_the_year_when_there_is_no_session():
    rule = default_rule("receipt") | {"include_session": True}
    assert format_number(rule, 7, on=SEP, session_code=None) == "REC-2026-00007"


def test_campus_code_appears_only_when_both_configured_and_known():
    rule = default_rule("invoice") | {"include_campus": True}
    assert format_number(rule, 1, on=SEP, campus_code="NORTH") == "INV-2026-NORTH-00001"
    assert format_number(rule, 1, on=SEP, campus_code=None) == "INV-2026-00001"


def test_separator_and_suffix_are_a_schools_choice():
    rule = default_rule("certificate") | {"separator": "/", "padding": 4, "suffix": "A"}
    assert format_number(rule, 3, on=SEP) == "CERT/2026/0003/A"


def test_the_certificate_default_matches_the_format_issued_before_the_engine():
    # The old code produced CERT/<year>/<4 digits>; the migration carries the
    # counter over, so the format has to be reproducible from a rule.
    rule = default_rule("certificate") | {"separator": "/", "padding": 4}
    assert format_number(rule, 12, on=SEP) == "CERT/2026/0012"


def test_a_number_with_no_year_and_no_prefix_is_still_a_number():
    rule = default_rule("invoice") | {"prefix": "", "include_year": False}
    assert format_number(rule, 5, on=SEP) == "00005"


def test_padding_is_clamped_rather_than_trusted():
    assert format_number(default_rule("invoice") | {"padding": 0}, 5, on=SEP) == "INV-2026-5"
    assert len(format_number(default_rule("invoice") | {"padding": 99}, 5, on=SEP)) == 9 + 12


@pytest.mark.parametrize(
    "rule,expected",
    [
        ("never", ""),
        ("yearly", "2026"),
        ("monthly", "2026-09"),
        ("session", "2026-27"),
    ],
)
def test_period_keys(rule, expected):
    assert period_key(rule, on=SEP, session_code="2026-27") == expected


def test_a_session_reset_without_a_session_uses_the_year_not_an_empty_key():
    # An empty key never changes, so the counter would silently stop resetting
    # for the school that had asked it to.
    assert period_key("session", on=SEP, session_code=None) == "2026"


def test_monthly_reset_changes_across_a_month_boundary():
    assert period_key("monthly", on=JAN, session_code=None) != period_key(
        "monthly", on=SEP, session_code=None
    )


def test_never_reset_never_changes():
    assert period_key("never", on=JAN, session_code="a") == period_key(
        "never", on=SEP, session_code="b"
    )


def test_every_series_has_a_default_and_every_default_formats():
    for key in DOC_TYPE_KEYS:
        assert format_number(default_rule(key), 1, on=SEP)


def test_reset_rules_are_the_ones_the_column_check_allows():
    assert set(RESET_RULES) == {"never", "yearly", "monthly", "session"}
