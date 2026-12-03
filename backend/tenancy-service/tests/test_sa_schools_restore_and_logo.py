"""Super admin Schools: the onboarding logo reaches the school, a deleted school's
slug points to restoring it, and the directory pages through every school.

The logo picked on Add School used to stay in the super admin's browser. It now
starts the school's own profile (the ``general`` document, Setup > General) as
that page stores its own upload, so every portal shows it, and the super admin's
profile of the school reads it back from there.
"""

from __future__ import annotations

import json
import uuid
from types import SimpleNamespace

import pytest
from app import school_profile
from app.api.routes import schools as routes
from app.repositories import SchoolRepository
from app.schemas import SchoolCreate, SchoolProfileSeed
from skolar_common.exceptions import AppError, ConflictError
from skolar_common.rbac import Role

from tests.conftest import FakeMembershipRepo, FakeSchoolRepo

SUPER = SimpleNamespace(user_id=str(uuid.uuid4()), email="ops@example.com", role=Role.SUPERADMIN,
                        is_superadmin=True, school_id=None)
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="


def _school(**kw) -> SchoolCreate:
    return SchoolCreate(name="Green Valley", slug="gv", **kw)


# ---- the logo in the profile document ----
def test_the_logo_goes_in_as_the_principals_page_keeps_it():
    doc = school_profile.general_document(_school(), SchoolProfileSeed(logo_url=PNG, logo_name="crest.png"))
    assert doc["logoUrl"] == PNG and doc["logoName"] == "crest.png"


def test_a_logo_without_a_name_is_called_school_logo():
    doc = school_profile.general_document(_school(), SchoolProfileSeed(logo_url=PNG))
    assert doc["logoName"] == "School logo"


def test_no_logo_writes_no_logo_keys():
    doc = school_profile.general_document(_school(), SchoolProfileSeed(logo_name="crest.png"))
    assert "logoUrl" not in doc and "logoName" not in doc


@pytest.mark.parametrize("bad", [
    "https://example.com/logo.png",                     # not inline: the portals read a data URL
    "data:text/html;base64,PHNjcmlwdD4=",               # not an image
    "data:image/png;base64,not base64!",
    "data:image/png;base64," + "A" * school_profile.LOGO_MAX_CHARS,  # over 512 KB
])
def test_a_logo_the_profile_could_not_use_is_refused(bad):
    assert "logo must be" in (school_profile.problem(_school(), SchoolProfileSeed(logo_url=bad)) or "")


def test_a_good_logo_passes():
    for t in school_profile.LOGO_TYPES:
        assert school_profile.problem(_school(), SchoolProfileSeed(logo_url=f"data:image/{t};base64,QUJD")) is None


# ---- provisioning ----
class _Db:
    def __init__(self) -> None:
        self.sql = []

    def begin_nested(self):
        db = self

        class _Savepoint:
            async def __aenter__(self):
                return db

            async def __aexit__(self, *exc):
                return False

        return _Savepoint()

    async def execute(self, stmt, params=None):
        self.sql.append((str(stmt), params))
        return SimpleNamespace(rowcount=1)


@pytest.fixture
def wired(monkeypatch):
    state = {"schools": FakeSchoolRepo(), "members": FakeMembershipRepo()}

    class _Auth:
        def __init__(self, _settings):
            pass

        async def create_user(self, *, email, password, full_name, school_id=None):
            return {"id": str(uuid.uuid4()), "existed": False}

        async def set_password(self, **_kw):
            return False  # email delivery off: the console must not claim it was sent

    async def _log(*_a, **_k):
        return None

    monkeypatch.setattr(routes, "AuthClient", _Auth)
    monkeypatch.setattr(routes, "SchoolRepository", lambda _db: state["schools"])
    monkeypatch.setattr(routes, "MembershipRepository", lambda _db: state["members"])
    monkeypatch.setattr(routes, "_log", _log)
    return state


def _provision(profile: dict | None, slug: str = "gv") -> routes.SchoolProvision:
    return routes.SchoolProvision(
        school={"name": "Green Valley", "slug": slug},
        admin={"email": "head@greenvalley.example.com", "full_name": "Asha Rao"},
        profile=profile,
    )


async def test_provisioning_saves_the_logo_to_the_school(wired):
    db = _Db()
    out = await routes.provision_school(_provision({"logo_url": PNG, "logo_name": "crest.png"}), SUPER, db)
    assert out.logo_saved is True and out.profile_seeded is True
    assert out.emailed is False
    value = json.loads(db.sql[0][1]["v"])
    assert value["logoUrl"] == PNG and value["logoName"] == "crest.png"


async def test_without_a_logo_none_is_reported_saved(wired):
    out = await routes.provision_school(_provision({"country": "India"}), SUPER, _Db())
    assert out.logo_saved is False


async def test_a_refused_logo_creates_nothing(wired):
    with pytest.raises(AppError, match="logo must be"):
        await routes.provision_school(_provision({"logo_url": "data:text/plain;base64,QUJD"}), SUPER, _Db())
    assert wired["schools"].by_slug == {}


# ---- a deleted school keeps its slug: say so, and point to restoring it ----
async def test_an_archived_schools_slug_points_to_restore(wired):
    old = await wired["schools"].create(name="Old Valley", slug="gv")
    old.status = "archived"
    with pytest.raises(ConflictError, match="Old Valley, which was deleted"):
        await routes.provision_school(_provision(None), SUPER, _Db())


async def test_a_live_schools_slug_is_simply_taken(wired):
    await wired["schools"].create(name="Old Valley", slug="gv")
    with pytest.raises(ConflictError) as exc:
        await routes.provision_school(_provision(None), SUPER, _Db())
    assert "already taken" in str(exc.value) and "Restore" not in str(exc.value)


# ---- the super admin reads the logo back ----
class _ReadDb:
    def __init__(self, value):
        self.value, self.params = value, None

    async def execute(self, _stmt, params=None):
        self.params = params
        return SimpleNamespace(scalar_one_or_none=lambda: self.value)


async def test_the_profile_reads_the_schools_logo():
    sid = str(uuid.uuid4())
    db = _ReadDb({"schoolName": "GV", "logoUrl": PNG, "logoName": "crest.png"})
    out = await routes.get_school_logo(sid, db)
    assert out.logo_url == PNG and out.logo_name == "crest.png"
    assert db.params == {"s": sid}


async def test_no_profile_or_no_logo_is_none():
    assert (await routes.get_school_logo(str(uuid.uuid4()), _ReadDb(None))).logo_url is None
    out = await routes.get_school_logo(str(uuid.uuid4()), _ReadDb({"logoUrl": "  ", "logoName": "x.png"}))
    assert out.logo_url is None and out.logo_name is None


# ---- paging is stable ----
async def test_pages_have_a_stable_order():
    seen = []

    class _Session:
        async def scalar(self, _stmt):
            return 0

        async def execute(self, stmt):
            seen.append(str(stmt))
            return SimpleNamespace(scalars=lambda: [])

    await SchoolRepository(_Session()).list_paginated(limit=100, offset=100)
    assert "ORDER BY schools.created_at DESC, schools.id" in seen[0]
