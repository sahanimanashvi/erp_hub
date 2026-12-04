"""refs WEL-117: a teacher can take their own rating for an area back off a card.

T1 cleared the Behaviour star and saved: no message, and the card still read
8.0/10 from that rating. The page left a cleared area out of the save, and
the server only adds or updates, so nothing ever removed it. A null rating
now removes the caller's own rating for that area and term (never another
teacher's).
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import student_ratings  # noqa: E402
from app.schemas import StudentRatingSave  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

T1 = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.TEACHER)
S1 = str(uuid.uuid4())


class _DB:
    def __init__(self, mine):
        self.mine, self.calls, self.deleted, self.added = mine, 0, [], []

    async def execute(self, _stmt):
        self.calls += 1
        if self.calls == 1:  # who is saving
            return SimpleNamespace(scalar_one_or_none=lambda: None)
        return SimpleNamespace(scalars=lambda: list(self.mine))

    async def delete(self, row):
        self.deleted.append(row)

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        return None

    async def commit(self):
        return None


@pytest.fixture(autouse=True)
def no_card(monkeypatch):
    async def card(db, student_id):
        return {"student_id": str(student_id)}

    monkeypatch.setattr(student_ratings, "rating_card", card)

    # T1 teaches S1; the scope check itself is pinned in
    # test_security_teacher_scope_writes.py.
    async def teaches(student_id, principal, db, **kw):
        return None

    monkeypatch.setattr(student_ratings, "assert_student_in_scope", teaches)


def _mine(category, rating):
    return SimpleNamespace(category=category, term="Term 1", rating=rating, remark=None,
                           rated_by_name="QA Teacher One")


def _save(*items):
    return StudentRatingSave(ratings=[{"student_id": S1, "term": "Term 1", **i} for i in items])


async def test_wel117_a_cleared_star_takes_my_rating_off():
    behaviour, sports = _mine("behaviour", 4), _mine("sports", 3)
    db = _DB([behaviour, sports])
    await student_ratings.save_ratings(
        _save({"category": "behaviour", "rating": None}, {"category": "sports", "rating": 5}),
        principal=T1, db=db)
    assert db.deleted == [behaviour]
    assert sports.rating == 5


async def test_clearing_an_area_i_never_rated_removes_nothing():
    db = _DB([_mine("sports", 3)])
    await student_ratings.save_ratings(_save({"category": "behaviour", "rating": None}),
                                       principal=T1, db=db)
    assert db.deleted == [] and db.added == []


def test_a_rating_is_still_1_to_5_or_null():
    with pytest.raises(ValueError):
        _save({"category": "behaviour", "rating": 6})
    assert _save({"category": "behaviour", "rating": None}).ratings[0].rating is None
