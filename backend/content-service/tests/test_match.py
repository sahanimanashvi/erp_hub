"""The doubt matcher and the practice-card conversion: pure functions, no database."""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/x")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789")

from app import match  # noqa: E402
from app.bank import _card, content_hash, to_practice  # noqa: E402


def score(a: str, b: str) -> float:
    return match.text_score(match.tokens(a), match.tokens(b))


def test_same_doubt_in_other_words_matches():
    assert score("What is HCF?", "explain hcf") == 1.0
    assert score("what is the highest common factor", "HCF meaning") == 1.0
    assert score("how do I find the HCF of two numbers", "How to find HCF of two numbers?") == 1.0
    assert score("what are zeros of a polynomial", "zeroes of polynomial meaning") == 1.0
    assert score("Why is root 2 irrational", "why is $\\sqrt{2}$ irrational") == 1.0


def test_different_numbers_never_match():
    assert score("find the HCF of 12 and 18", "find the HCF of 96 and 404") == 0.0
    assert score("why is sqrt 3 irrational", "why is sqrt 2 irrational") == 0.0


def test_one_word_apart_is_a_different_doubt():
    # Four content words each, one different: 0.75, under the 0.8 threshold.
    assert score("why is root 2 irrational", "is root 2 times root 2 irrational") < 0.8
    assert score("are all prime numbers odd?", "is every prime number odd") == 1.0
    assert score("prove that root 2 is irrational", "why is sqrt 2 irrational") == 1.0


def test_method_is_not_meaning():
    assert score("how to find hcf", "what is hcf") < 0.75


def test_unrelated_doubts_stay_apart():
    assert score("what is the discriminant", "what is the distance formula") < 0.75
    assert score("b^2 - 4ac meaning", "what is the discriminant") == 1.0


def test_teach_me_names_a_topic():
    want = match.lesson_query("Teach me Distance formula.")
    assert match.title_match(want, "Distance Formula") == 1.0
    assert match.title_match(want, "Section Formula") < 0.8


def test_numeric_question_to_practice_card():
    q = to_practice("id-1", {"type": "numeric", "stem": "LCM of $12$, $15$, $21$?", "difficulty": "medium",
                             "answer": {"value": 420, "tolerance": 0, "unit": None},
                             "hints": ["a", "b", "c"], "steps": ["s1"]})
    assert q["answer"] == "420" and q["bank_id"] == "id-1" and q["hints"] == ["a", "b", "c"]


def test_fill_blank_to_practice_card():
    q = to_practice("id-2", {"type": "fill_blank", "stem": "In $140 = 2^k \\times 35$, k is {{1}}.",
                             "blanks": [{"n": 1, "accept": ["2", "two"]}], "hints": [], "steps": []})
    assert q["question"].endswith("k is ____.") and q["answer"] == "2" and q["accept"] == ["2", "two"]
    saved = to_practice("id-3", {"type": "fill_blank", "stem": "x + 1 = 3. Find x.\n\nAnswer: {{1}}",
                                 "blanks": [{"n": 1, "accept": ["2"]}]})
    assert saved["question"] == "x + 1 = 3. Find x."


def test_mcq_is_not_a_practice_card():
    assert to_practice("id-4", {"type": "mcq", "stem": "?", "options": []}) is None


def test_card_shape_and_hash():
    assert _card({"title": "", "points": ["x"]}) is None
    c = _card({"title": "HCF", "points": ["p"], "formula": "", "example": {"given": "g", "steps": [], "answer": "a"}})
    assert c == {"title": "HCF", "points": ["p"], "formula": None, "diagram": None,
                 "example": {"given": "g", "steps": [], "answer": "a"}}
    assert content_hash("faq", {"a": 1, "b": 2}) == content_hash("faq", {"b": 2, "a": 1})
