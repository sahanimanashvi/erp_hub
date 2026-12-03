"""WEBS-012: giving a page an address another page already has says so.

Website > Pages, About Us, Address set to the Home page's address (both top
level), Save changes: the principal got "An unexpected error occurred" instead
of "A page at '/new-page' already exists here."

The unique index did refuse the clash, and update_page caught it, but it built
the message from row.slug after the failed flush had rolled the transaction
back. That expired the row, so reading its slug went back to the database on a
closed transaction and raised again: a 500 in place of the 409. create_page
never had this, because it uses its own `slug` variable.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ConflictError  # noqa: E402

from app.api.routes import site as routes  # noqa: E402
from app.schemas import SitePageUpdate  # noqa: E402


class _ExpiringPage:
    """A page row whose attributes, like an ORM row's, cannot be read once the
    transaction that loaded it has been rolled back."""

    def __init__(self) -> None:
        self._expired = False
        self._slug = "about-us"
        self.id = "about"
        self.title = "About Us"
        self.is_home = False

    @property
    def slug(self) -> str:
        if self._expired:
            raise RuntimeError("Can't operate on closed transaction inside context manager.")
        return self._slug

    @slug.setter
    def slug(self, value: str) -> None:
        self._slug = value


class _Result:
    def __init__(self, row) -> None:
        self._row = row

    def scalar_one_or_none(self):
        return self._row


class _ClashingSession:
    def __init__(self, row: _ExpiringPage) -> None:
        self.row = row

    async def execute(self, *_a, **_k):
        return _Result(self.row)

    async def flush(self) -> None:
        self.row._expired = True
        raise Exception(  # noqa: TRY002 - what asyncpg's IntegrityError reads as
            'duplicate key value violates unique constraint "uq_site_page_slug"'
        )


def test_webs_012_duplicate_address_is_a_conflict_with_the_address():
    principal = SimpleNamespace(school_id="school-1")
    db = _ClashingSession(_ExpiringPage())

    with pytest.raises(ConflictError) as err:
        asyncio.run(routes.update_page(
            "about", SitePageUpdate(slug="new-page"), principal=principal, db=db,
        ))

    assert "A page at '/new-page' already exists here." in str(err.value.message)
