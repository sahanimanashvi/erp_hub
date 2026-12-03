"""Principal TEST 2 BUG-046 / BUG-048: a book's category is one the school made.

The Book Catalog's category list was built in (Textbook, Fiction, Magazine ...)
and never showed the categories made in Setup > Library Setup (BUG-046), and the
tester asked for the built-in ones to go (BUG-048). A new or changed category is
now one of the school's own; a book keeps whatever category it already has.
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

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import library as routes  # noqa: E402
from app.schemas import LibraryBookCreate, LibraryBookUpdate  # noqa: E402

CATS = ["Biography", "Science Fiction"]


def test_the_schools_category_is_kept_in_its_spelling() -> None:
    assert routes.library_category("  science   fiction ", CATS) == "Science Fiction"


def test_sheet_r5_048_a_built_in_category_the_school_did_not_make_is_refused() -> None:
    with pytest.raises(AppError, match="not one of the library's categories"):
        routes.library_category("Magazine", CATS)


def test_blank_is_no_category_and_a_school_without_a_list_is_not_held_to_one() -> None:
    assert routes.library_category("  ", CATS) is None
    assert routes.library_category("Magazine", []) == "Magazine"


class _Db:
    """school_settings answers with the school's categories; anything else stops the test."""

    def __init__(self, book=None) -> None:
        self.book = book
        self.added = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        if "school_settings" in sql:
            value = {"cats": [{"id": 1, "name": n, "code": n[:3].upper()} for n in CATS]}
            return types.SimpleNamespace(first=lambda: (value,))
        if "regexp_replace" in sql:
            return types.SimpleNamespace(first=lambda: None)
        return types.SimpleNamespace(scalar_one_or_none=lambda: self.book)

    def add(self, row) -> None:
        self.added.append(row)

    async def flush(self) -> None:
        raise _Added


class _Added(Exception):
    pass


def test_sheet_r5_046_create_takes_the_schools_category() -> None:
    db = _Db()
    with pytest.raises(_Added):
        asyncio.run(routes.create_book(LibraryBookCreate(title="Wings", category="biography"),
                                       types.SimpleNamespace(school_id=str(uuid.uuid4())), db))
    assert db.added[0].category == "Biography"


def test_sheet_r5_048_create_refuses_a_built_in_category() -> None:
    db = _Db()
    with pytest.raises(AppError, match="Setup > Library Setup"):
        asyncio.run(routes.create_book(LibraryBookCreate(title="Wings", category="Textbook"),
                                       types.SimpleNamespace(school_id=str(uuid.uuid4())), db))
    assert not db.added


def test_an_edit_keeps_an_old_built_in_category() -> None:
    book = types.SimpleNamespace(id=uuid.uuid4(), title="Old", author=None, isbn=None, category="Textbook",
                                 total_copies=1, available_copies=1)
    db = _Db(book)

    async def _commit() -> None:
        return None

    db.commit = _commit
    out = asyncio.run(routes.update_book(str(book.id), LibraryBookUpdate(title="Old (2nd ed.)", category="Textbook"),
                                         types.SimpleNamespace(), db))
    assert out.category == "Textbook"
    with pytest.raises(AppError):
        asyncio.run(routes.update_book(str(book.id), LibraryBookUpdate(category="Magazine"), types.SimpleNamespace(), db))
