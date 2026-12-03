"""LIB-020: a second catalogue entry with an ISBN already in the library is refused.

It was taken without a word, and the issue desk's ISBN scan only ever found
the first entry, so the duplicate's copies could never be issued by ISBN.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ConflictError  # noqa: E402

from app.api.routes import library as routes  # noqa: E402

EXISTING = types.SimpleNamespace(id=str(uuid.uuid4()), title="QA Wings of Fire")


class _Db:
    """Answers the duplicate lookup like Postgres would for one stored ISBN 978-8173711466."""

    def __init__(self) -> None:
        self.params: list[dict] = []

    async def execute(self, _sql, params=None):
        self.params.append(params)
        hit = params["k"] == "9788173711466" and params["id"] != EXISTING.id
        return types.SimpleNamespace(first=lambda: EXISTING if hit else None)


@pytest.mark.parametrize("isbn", ["978-8173711466", "9788173711466", " 978 81 7371 146 6 "])
def test_lib_020_same_isbn_is_refused_however_it_is_typed(isbn) -> None:
    with pytest.raises(ConflictError, match="already in the catalogue as 'QA Wings of Fire'"):
        asyncio.run(routes._refuse_duplicate_isbn(_Db(), isbn))


@pytest.mark.parametrize("isbn", [None, "", "  ", "978-0000000000"])
def test_lib_020_no_or_new_isbn_goes_on(isbn) -> None:
    asyncio.run(routes._refuse_duplicate_isbn(_Db(), isbn))


def test_lib_020_a_book_keeps_its_own_isbn_when_edited() -> None:
    asyncio.run(routes._refuse_duplicate_isbn(_Db(), "978-8173711466", EXISTING.id))


def test_lib_020_create_checks_before_adding() -> None:
    from app.schemas import LibraryBookCreate

    body = LibraryBookCreate(title="QA Wings of Fire", isbn="978-8173711466", total_copies=1)
    db = _Db()
    db.add = lambda _row: pytest.fail("a duplicate was added")
    with pytest.raises(ConflictError):
        asyncio.run(routes.create_book(body, types.SimpleNamespace(), db))
