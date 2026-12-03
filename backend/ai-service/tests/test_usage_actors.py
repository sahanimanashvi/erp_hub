"""The per-person breakdown of a school's AI use.

The principal's AI Tutor screen showed six invented pupils; it now lists the
people in the school's own ledger. These pin the arithmetic that turns the
per-feature GROUP BY into one row per person.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.usage import summarise_actors  # noqa: E402

T1 = datetime(2026, 9, 1, 10, tzinfo=UTC)
T2 = datetime(2026, 9, 2, 10, tzinfo=UTC)


def test_one_row_per_person_with_their_total():
    rows = [("u1", "tutor_answer", 5, T1), ("u1", "notes.transcribe", 2, T2), ("u2", "tutor_answer", 3, T1)]
    out = summarise_actors(rows)
    assert [(e["actor_id"], e["calls"]) for e in out] == [("u1", 7), ("u2", 3)]


def test_last_active_is_the_latest_across_features():
    out = summarise_actors([("u1", "a", 1, T1), ("u1", "b", 1, T2)])
    assert out[0]["last_at"] == T2.isoformat()


def test_top_feature_is_the_one_used_most():
    out = summarise_actors([("u1", "tutor_answer", 9, T1), ("u1", "teacher.quiz", 2, T2)])
    assert out[0]["top_feature"] == "tutor_answer"


def test_busiest_first_and_ties_are_stable():
    out = summarise_actors([("b", "x", 2, T1), ("a", "x", 2, T1), ("c", "x", 5, T1)])
    assert [e["actor_id"] for e in out] == ["c", "a", "b"]


def test_an_empty_ledger_is_an_empty_list():
    # A new school: nobody has used AI, and the screen must say so rather than
    # show anybody.
    assert summarise_actors([]) == []


def test_no_private_working_leaks_into_the_response():
    out = summarise_actors([("u1", "x", 1, T1)])
    assert set(out[0]) == {"actor_id", "calls", "last_at", "top_feature", "features"}


def test_every_feature_a_person_used_is_listed_busiest_first():
    # Principal BUG-159: "mostly used" showed one feature and hid the rest.
    out = summarise_actors([("u1", "tutor_answer", 9, T1), ("u1", "teacher.quiz", 2, T2), ("u1", "grading", 2, T1)])
    assert out[0]["features"] == [
        {"feature": "tutor_answer", "calls": 9},
        {"feature": "grading", "calls": 2},
        {"feature": "teacher.quiz", "calls": 2},
    ]
