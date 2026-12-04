"""Security regression: generated temporary passwords are not guessable.

Invite, re-invite, Add Employee, a new school's principal and "reset to a new
password" all handed out one of ten words, "@" and four digits ("Maple@4821"):
90,000 possibilities, about 16 bits. Now two words from 256, a symbol and four
digits from the OS random source: about 31 bits, still easy to read aloud.
"""

from __future__ import annotations

import math
import re

import pytest
from app.api.routes import memberships, schools
from skolar_common import security

SHAPE = re.compile(r"^([A-Z][a-z]+)([A-Z][a-z]+)([@#$%])(\d{4})$")


@pytest.mark.parametrize("generate", [memberships._temp_password, schools._temp_password])
def test_the_password_has_the_new_shape(generate):
    for _ in range(200):
        pw = generate()
        m = SHAPE.match(pw)
        assert m, pw
        assert m.group(1) in security.PASSWORD_WORDS and m.group(2) in security.PASSWORD_WORDS


def test_there_are_enough_possibilities():
    words = security.PASSWORD_WORDS
    assert len(words) >= 200 and len(set(words)) == len(words)
    space = len(words) ** 2 * len(security.PASSWORD_SYMBOLS) * 10_000
    assert math.log2(space) > 30


@pytest.mark.parametrize("generate", [memberships._temp_password, schools._temp_password])
def test_it_draws_from_the_secure_random_source(generate, monkeypatch):
    picks: list = []

    def choice(seq):
        picks.append(seq)
        return seq[0]

    monkeypatch.setattr(security.secrets, "choice", choice)
    monkeypatch.setattr(security.secrets, "randbelow", lambda n: 7)
    assert generate() == "AcornAcorn@0007"
    assert len(picks) == 3
