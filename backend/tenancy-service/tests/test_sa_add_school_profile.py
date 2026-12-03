"""Super admin Add School: board, place and contact mobile (BUG-014, -015, -017, -019).

The form's country, state, city, pincode, address, phone and board start the
school's own profile (the ERP's ``general`` setting, Setup > General) in the
provisioning transaction, never over a profile the school already has. The
board's bank code goes on ``schools.board``. The contact mobile is digits only.
"""

from __future__ import annotations

import json
import uuid
from types import SimpleNamespace

import pytest
from app import school_profile
from app.api.routes import schools as routes
from app.schemas import SchoolCreate, SchoolProfileSeed, SchoolUpdate
from pydantic import ValidationError as PydanticError
from skolar_common.exceptions import AppError
from skolar_common.rbac import Role
from sqlalchemy.exc import ProgrammingError

from tests.conftest import FakeMembershipRepo, FakeSchoolRepo

SUPER = SimpleNamespace(user_id=str(uuid.uuid4()), email="ops@example.com", role=Role.SUPERADMIN,
                        is_superadmin=True, school_id=None)


# ---- the contact mobile (BUG-017) ----
@pytest.mark.parametrize("phone", ["98765abcde", "phone", "987654321", "+9198765432109", "98-76"])
def test_add_school_refuses_a_phone_that_is_not_10_to_12_digits(phone):
    with pytest.raises(PydanticError):
        SchoolCreate(name="Green Valley", slug="gv", phone=phone)


@pytest.mark.parametrize(("typed", "kept"), [
    ("9876543210", "9876543210"),
    ("+91 98765 43210", "+919876543210"),
    ("919876543210", "919876543210"),
])
def test_add_school_keeps_the_phone_as_digits(typed, kept):
    assert SchoolCreate(name="Green Valley", slug="gv", phone=typed).phone == kept


def test_a_profile_save_may_still_send_a_foreign_number():
    # The principal's School Profile saves its phone here too: 7 to 15 digits abroad.
    assert SchoolUpdate(phone="+65 6123 4567").phone == "+6561234567"
    with pytest.raises(PydanticError):
        SchoolUpdate(phone="call the office")


# ---- the board (BUG-019) ----
def test_the_board_is_a_content_bank_code():
    assert SchoolCreate(name="Green Valley", slug="gv", board="mh-sb").board == "mh-sb"
    for bad in ("CBSE", "c", "cbse board"):
        with pytest.raises(PydanticError):
            SchoolCreate(name="Green Valley", slug="gv", board=bad)


def test_the_profile_board_follows_the_bank_board_when_none_was_chosen():
    assert school_profile.profile_board(None, "cbse") == "CBSE"
    assert school_profile.profile_board(None, "cisce") == "ICSE"
    assert school_profile.profile_board(None, "tn-sb") == "State Board"
    assert school_profile.profile_board("IB", None) == "IB"
    assert school_profile.profile_board(None, None) is None


def test_the_profile_board_takes_any_case_and_the_bank_code():
    """Finance flow test 2026-12-02: profile.board "cbse" (the code school.board
    takes) was refused with "Choose the board from the list"."""
    school = SchoolCreate(name="Green Valley", slug="gv", board="cbse")
    for typed in ("CBSE", "cbse", "Cbse"):
        assert school_profile.problem(school, SchoolProfileSeed(board=typed)) is None
        assert school_profile.profile_board(typed, "cbse") == "CBSE"
    assert school_profile.profile_board("cisce", None) == "ICSE"
    assert school_profile.profile_board("state board", None) == "State Board"
    assert "Choose the board" in school_profile.problem(school, SchoolProfileSeed(board="Oxford"))


# ---- the place (BUG-014, BUG-015) ----
def _school(**kw) -> SchoolCreate:
    return SchoolCreate(name="Green Valley", slug="gv", **kw)


@pytest.mark.parametrize(("kw", "seed", "why"), [
    ({}, {"state": "Gondwana"}, "not a state"),
    ({"city": "New Delhi"}, {"state": "Uttar Pradesh"}, "New Delhi is in Delhi"),
    ({"city": "Lucknow"}, {"state": "Uttar Pradesh", "pincode": "012345"}, "6 digits"),
    ({"city": "Lucknow"}, {"state": "UP", "pincode": "22600"}, "6 digits"),
    ({"city": "Maharashtra"}, {"state": "Gujarat"}, "is a state"),
    ({"city": "D3lhi"}, {"state": "Delhi"}, "letters only"),
    ({}, {"board": "Cambridge"}, "from the list"),
    ({"city": "Dubai"}, {"country": "United Arab Emirates", "state": "Dubai!"}, "letters only"),
])
def test_a_place_the_profile_would_refuse_is_refused_here(kw, seed, why):
    assert why in (school_profile.problem(_school(**kw), SchoolProfileSeed(**seed)) or "")


@pytest.mark.parametrize(("kw", "seed"), [
    ({"city": "Lucknow"}, {"state": "up", "pincode": "226001"}),
    ({"city": "Chandauli"}, {"state": "Uttar Pradesh"}),  # a town the list does not carry
    ({"city": "Dubai"}, {"country": "United Arab Emirates", "state": "Dubai", "pincode": "00000"}),
    ({}, {}),
])
def test_a_good_place_passes(kw, seed):
    assert school_profile.problem(_school(**kw), SchoolProfileSeed(**seed)) is None


def test_the_profile_document_is_in_the_profiles_own_spellings():
    doc = school_profile.general_document(
        _school(city="lucknow", address=" 14  Hazratganj ", phone="+91 98765 43210", board="cbse"),
        SchoolProfileSeed(state="u.p.", pincode="226001"),
    )
    assert doc == {
        "schoolName": "Green Valley", "address": "14 Hazratganj", "city": "Lucknow",
        "state": "Uttar Pradesh", "country": "India", "pincode": "226001",
        "phone": "9876543210", "board": "CBSE",
    }


def test_nothing_unknown_is_written_blank():
    doc = school_profile.general_document(_school(), None)
    assert doc == {"schoolName": "Green Valley"}


# ---- provisioning writes it, once ----
class _Db:
    """Records the profile insert; ``fail`` makes it raise as a missing table would."""

    def __init__(self, fail: bool = False) -> None:
        self.fail, self.sql = fail, []

    def begin_nested(self):
        db = self

        class _Savepoint:
            async def __aenter__(self):
                return db

            async def __aexit__(self, *exc):
                return False

        return _Savepoint()

    async def execute(self, stmt, params=None):
        if self.fail:
            raise ProgrammingError(str(stmt), params, Exception("relation does not exist"))
        self.sql.append((str(stmt), params))
        return SimpleNamespace(rowcount=1)


@pytest.fixture
def wired(monkeypatch):
    state = {"schools": FakeSchoolRepo(), "members": FakeMembershipRepo(), "users": []}

    class _Auth:
        def __init__(self, _settings):
            pass

        async def create_user(self, *, email, password, full_name, school_id=None):
            state["users"].append(email)
            return {"id": str(uuid.uuid4()), "existed": False}

        async def set_password(self, **_kw):
            return True

    async def _log(*_a, **_k):
        return None

    monkeypatch.setattr(routes, "AuthClient", _Auth)
    monkeypatch.setattr(routes, "SchoolRepository", lambda _db: state["schools"])
    monkeypatch.setattr(routes, "MembershipRepository", lambda _db: state["members"])
    monkeypatch.setattr(routes, "_log", _log)
    return state


def _provision(profile: dict | None, **school) -> routes.SchoolProvision:
    return routes.SchoolProvision(
        school={"name": "Green Valley", "slug": "gv", **school},
        admin={"email": "head@greenvalley.example.com", "full_name": "Asha Rao"},
        profile=profile,
    )


async def test_provisioning_starts_the_schools_profile(wired):
    db = _Db()
    out = await routes.provision_school(
        _provision({"state": "Karnataka", "pincode": "560001", "board": "State Board"},
                   city="Bengaluru", phone="9876543210", board="ka-sb"),
        SUPER, db,
    )
    assert out.profile_seeded is True
    assert out.school.board == "ka-sb"
    [(sql, params)] = db.sql
    assert "INSERT INTO school_settings" in sql and "ON CONFLICT (school_id, key) DO NOTHING" in sql
    assert params["s"] == out.school.id
    assert json.loads(params["v"]) == {
        "schoolName": "Green Valley", "city": "Bengaluru", "state": "Karnataka", "country": "India",
        "pincode": "560001", "phone": "9876543210", "board": "State Board",
    }


async def test_a_refused_place_creates_nothing(wired):
    with pytest.raises(AppError, match="not Uttar Pradesh"):
        body = _provision({"state": "Uttar Pradesh"}, city="New Delhi")
        await routes.provision_school(body, SUPER, _Db())
    assert wired["users"] == [] and wired["schools"].by_slug == {}


async def test_a_database_without_the_erp_tables_still_onboards(wired):
    out = await routes.provision_school(_provision({"state": "Goa"}), SUPER, _Db(fail=True))
    assert out.profile_seeded is False
    assert "gv" in wired["schools"].by_slug


async def test_an_older_control_plane_without_a_profile_still_seeds_what_it_sent(wired):
    db = _Db()
    out = await routes.provision_school(_provision(None, city="Pune"), SUPER, db)
    assert out.profile_seeded is True
    assert json.loads(db.sql[0][1]["v"]) == {"schoolName": "Green Valley", "city": "Pune"}


async def test_the_cell_route_passes_the_profile_through(wired):
    from app.api.routes import cell

    db = _Db()
    out = await cell.provision(_provision({"state": "Kerala"}, city="Kochi"), SUPER, db)
    assert json.loads(db.sql[0][1]["v"])["state"] == "Kerala"
    assert out.profile_seeded is True


# ---- the board can be changed and unset afterwards ----
async def test_the_board_is_updated_and_unset(monkeypatch):
    school = SimpleNamespace(
        id=uuid.uuid4(), name="GV", slug="gv", status="active", plan="basic",
        phone=None, city=None, address=None, institution_type="school", board=None,
    )

    class _Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return school

    async def _log(*_a, **_k):
        return None

    class _Flush:
        async def flush(self):
            return None

    monkeypatch.setattr(routes, "SchoolRepository", _Repo)
    monkeypatch.setattr(routes, "_log", _log)
    monkeypatch.setattr(routes, "assert_school_admin", lambda *_a: None)
    out = await routes.update_school(str(school.id), SchoolUpdate(board="cbse"), SUPER, _Flush())
    assert out.board == "cbse"
    out = await routes.update_school(str(school.id), SchoolUpdate(board=""), SUPER, _Flush())
    assert out.board is None
