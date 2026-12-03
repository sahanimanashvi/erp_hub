"""Principal BUG-49: a login left behind by a refused Add Employee is reused.

Add Employee creates the login first. When the employee record was then refused,
the login stayed, and every later attempt for that email answered "A login with
this email already exists", so the person could never be added. Provisioning now
takes back a staff-role login that no employee record uses; a login someone does
use, and any parent's or student's, is still refused.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import schools as routes
from skolar_common.exceptions import AppError

SCHOOL = uuid.uuid4()
PRINCIPAL = SimpleNamespace(user_id=uuid.uuid4(), school_id=SCHOOL, role=None)


class _DB:
    def __init__(self, staff_claims: bool) -> None:
        self.staff_claims = staff_claims

    async def execute(self, *_a, **_k):
        hit = SimpleNamespace() if self.staff_claims else None
        return SimpleNamespace(first=lambda: hit)


@pytest.fixture
def wired(monkeypatch):
    state = {"membership": None, "created": [], "password_set": [], "existed": True, "set_kw": []}

    class _Auth:
        def __init__(self, _settings):
            pass

        async def create_user(self, *, email, password, full_name, school_id=None):
            state["create_school"] = school_id
            return {"id": str(state["user_id"]), "existed": state["existed"]}

        async def set_password(self, *, email, password, **kw):
            state["password_set"].append(password)
            state["set_kw"].append(kw)
            return True

    class _Members:
        def __init__(self, _db):
            pass

        async def get_for_user_school(self, *, user_id, school_id):
            return state["membership"]

        async def create(self, **kw):
            state["created"].append(kw)

    class _Schools:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return SimpleNamespace(name="Green Valley", slug="green-valley")

    async def _log(*_a, **_k):
        return None

    state["user_id"] = uuid.uuid4()
    monkeypatch.setattr(routes, "AuthClient", _Auth)
    monkeypatch.setattr(routes, "MembershipRepository", _Members)
    monkeypatch.setattr(routes, "SchoolRepository", _Schools)
    monkeypatch.setattr(routes, "assert_school_admin", lambda _p, _s: None)
    monkeypatch.setattr(routes, "_log", _log)
    return state


def _body(password: str | None = None):
    return routes.MemberProvision(email="new.hire@example.com", full_name="New Hire", role="teacher", password=password)


async def test_an_unclaimed_staff_login_is_reused_with_a_new_password(wired):
    wired["membership"] = SimpleNamespace(user_id=wired["user_id"], role="staff", status="active")
    out = await routes.provision_member(_body("Typed@1234"), PRINCIPAL, _DB(staff_claims=False))
    assert out["user_id"] == str(wired["user_id"])
    assert wired["membership"].role == "teacher"
    assert wired["password_set"] == ["Typed@1234"]
    assert wired["created"] == []


async def test_a_login_an_employee_uses_is_still_refused(wired):
    wired["membership"] = SimpleNamespace(user_id=wired["user_id"], role="teacher", status="active")
    with pytest.raises(AppError, match="already exists"):
        await routes.provision_member(_body(), PRINCIPAL, _DB(staff_claims=True))
    assert wired["password_set"] == []


@pytest.mark.parametrize("role", ["parent", "student"])
async def test_a_family_login_is_never_taken_over(wired, role):
    wired["membership"] = SimpleNamespace(user_id=wired["user_id"], role=role, status="active")
    with pytest.raises(AppError, match="already exists"):
        await routes.provision_member(_body(), PRINCIPAL, _DB(staff_claims=False))
    assert wired["password_set"] == []


# --- one school's login never handed to another (security review, shared logins) ---

async def test_an_existing_login_from_elsewhere_joins_without_its_password_changed(wired):
    """A teacher who also works at another school (or any login whose email is
    typed here) joins this school with their own password. It used to be reset
    and emailed — handing this school that person's account everywhere."""
    wired["membership"] = None   # not a member here yet
    wired["existed"] = True      # but the login exists (another school's)
    out = await routes.provision_member(_body("Typed@1234"), PRINCIPAL, _DB(staff_claims=False))
    assert wired["password_set"] == []
    assert out["password_set"] is False
    assert out["temp_password"] is None
    assert wired["created"] and wired["created"][0]["role"] == "teacher"


async def test_a_new_login_is_issued_by_this_school_and_its_password_set_as_this_school(wired):
    wired["membership"] = None
    wired["existed"] = False
    out = await routes.provision_member(_body("Typed@1234"), PRINCIPAL, _DB(staff_claims=False))
    assert wired["create_school"] == str(SCHOOL)
    assert wired["password_set"] == ["Typed@1234"]
    # Named by id, on behalf of this school (never "platform"): auth checks ownership.
    kw = wired["set_kw"][0]
    assert kw["user_id"] == str(wired["user_id"])
    assert kw["school_id"] == str(SCHOOL)
    assert not kw.get("platform")
    assert out["temp_password"] == "Typed@1234"
