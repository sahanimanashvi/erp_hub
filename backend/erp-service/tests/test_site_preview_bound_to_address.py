"""A school's draft website renders only on that school's own address.

The renderer runs a draft as written (its markup, stylesheet and script), and a
school's address is also its portal's origin, where its members' sign-in
tokens are kept. A preview token was checked for its school and nothing else,
and any teacher could mint one, so a teacher at school A could send school B's
principal ``https://<b>…/site-preview/?preview=<A's token>`` and run A's draft
script on B's origin. Now minting needs ERP_MANAGE, the token names its
school's address, and the preview reads refuse it on any other.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import site as routes  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

SCHOOL_A = str(uuid.uuid4())


class _Row:
    def __init__(self, row):
        self._row = row

    def first(self):
        return self._row


class _SlugDb:
    """What the mint reads: the school's slug."""

    def __init__(self, slug):
        self.slug = slug

    async def execute(self, *_a, **_k):
        return _Row((self.slug,))

    async def commit(self):
        pass


class _NoDb:
    """A preview refused on its token must not reach the database at all."""

    async def execute(self, *_a, **_k):
        raise AssertionError("read the draft for a refused preview")


def _who(role: Role, *perms: Permission) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL_A, role=role,
                     permissions=frozenset(perms))


def _mint(monkeypatch, slug="school-a") -> str:
    monkeypatch.setattr(routes, "active_school_id", lambda _p: SCHOOL_A)
    out = asyncio.run(routes.mint_preview_token(
        principal=_who(Role.PRINCIPAL), db=_SlugDb(slug)))
    assert out["slug"] == slug
    return out["token"]


def _mint_guard():
    return inspect.signature(routes.mint_preview_token).parameters["principal"].default.dependency


@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.ACCOUNTANT, Role.HR])
def test_school_staff_without_erp_manage_cannot_mint_a_preview(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(_mint_guard()(principal=_who(role)))


def test_the_principal_and_an_office_with_erp_manage_can():
    for p in (_who(Role.PRINCIPAL), _who(Role.STAFF, Permission.ERP_MANAGE)):
        assert asyncio.run(_mint_guard()(principal=p)) is p


def test_a_token_opens_on_its_own_schools_address(monkeypatch):
    token = _mint(monkeypatch)
    assert routes._school_from_preview_token(token, site="school-a") == SCHOOL_A
    assert routes._school_from_preview_token(token, site="School-A") == SCHOOL_A


def test_a_token_is_refused_on_another_schools_address(monkeypatch):
    token = _mint(monkeypatch)
    with pytest.raises(ForbiddenError):
        routes._school_from_preview_token(token, site="school-b")
    # Both preview reads the renderer makes, before anything of the draft is read.
    with pytest.raises(ForbiddenError):
        asyncio.run(routes.preview_site(token, template=None, site="school-b", db=_NoDb()))
    with pytest.raises(ForbiddenError):
        asyncio.run(routes.preview_page(token, path="", site="school-b", db=_NoDb()))


def test_with_school_addresses_on_a_preview_must_name_one(monkeypatch):
    token = _mint(monkeypatch)
    monkeypatch.setenv("SCHOOL_SUBDOMAINS", "1")
    with pytest.raises(ForbiddenError):
        routes._school_from_preview_token(token)
    assert routes._school_from_preview_token(token, site="school-a") == SCHOOL_A


def test_with_school_addresses_off_one_shared_origin_still_previews(monkeypatch):
    token = _mint(monkeypatch)
    monkeypatch.delenv("SCHOOL_SUBDOMAINS", raising=False)
    assert routes._school_from_preview_token(token) == SCHOOL_A


def test_a_token_minted_before_it_named_an_address_opens_on_none(monkeypatch):
    from skolar_common.security import create_token

    old = create_token(
        subject=SCHOOL_A, secret=routes._settings.jwt_secret_key,
        algorithm=routes._settings.jwt_algorithm, expires_delta=routes._PREVIEW_TTL,
        token_type=routes._PREVIEW_TOKEN_TYPE,
    )
    with pytest.raises(ForbiddenError):
        routes._school_from_preview_token(old, site="school-a")
