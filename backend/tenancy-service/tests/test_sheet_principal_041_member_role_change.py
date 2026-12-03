"""Principal BUG-041: Members & Access, Edit Member, a new role showed an error and did not stick.

The save changed the row, flushed, and then built its answer from
``m.updated_at``. That column is ``onupdate=now()``, worked out by the database,
so the UPDATE leaves it expired; reading it back on an async session is a lazy
load outside the event loop's greenlet, which raised, and the request rolled the
role back. A suspended member put back to active failed the same way. The route
now refreshes the row after the flush.

It also refuses, in words, what used to be a 500 or a silent hole: a role that
person already holds here (one membership per role), a role the Members screen
does not give (``superadmin``, or a word the sign-in cannot read), and a
principal changing their own role.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from app.api.routes import memberships as routes
from app.models import TimestampMixin
from skolar_common.exceptions import AppError, ConflictError
from sqlalchemy import String, create_engine, inspect
from sqlalchemy.exc import MissingGreenlet
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

PRINCIPAL = SimpleNamespace(user_id=str(uuid.uuid4()))


class _Row:
    """A membership whose updated_at behaves as the ORM's does after an UPDATE."""

    def __init__(self, role: str = "teacher", status: str = "active", user_id: uuid.UUID | None = None):
        self.id = uuid.uuid4()
        self.user_id = user_id or uuid.uuid4()
        self.school_id = uuid.uuid4()
        self.role = role
        self.status = status
        self.created_at = datetime.now(UTC)
        self._updated_at = self.created_at
        self.expired = False

    @property
    def updated_at(self) -> datetime:
        if self.expired:
            raise MissingGreenlet("greenlet_spawn has not been called; can't call await_only() here.")
        return self._updated_at


class _DB:
    def __init__(self, row: _Row):
        self.row = row
        self.before = (row.role, row.status)

    async def flush(self):
        # Only a real change is an UPDATE, and only an UPDATE expires updated_at.
        if (self.row.role, self.row.status) != self.before:
            self.row.expired = True

    async def refresh(self, obj, *args, **kwargs):
        obj.expired = False
        obj._updated_at = datetime.now(UTC)


@pytest.fixture
def setup(monkeypatch):
    state = SimpleNamespace(row=_Row(), other=None)

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return state.row

        async def get_for_user_school(self, *, user_id, school_id, role=None):
            o = state.other
            return o if o is not None and o.role == role else None

    class _Log:
        def __init__(self, db):
            pass

        async def record(self, **_kw):
            return None

    async def no_logins(_db, _ids):
        return {}

    monkeypatch.setattr(routes, "MembershipRepository", _Repo)
    monkeypatch.setattr(routes, "ActivityLogRepository", _Log)
    monkeypatch.setattr(routes, "assert_school_admin", lambda _p, _s: None)
    monkeypatch.setattr(routes, "_logins", no_logins)
    return state


async def _patch(state, **body):
    return await routes.update_membership(str(state.row.id), routes.RbacMemberUpdate(**body), PRINCIPAL, _DB(state.row))


async def test_an_active_member_gets_their_new_role(setup) -> None:
    out = await _patch(setup, status="active", role="accountant")
    assert out.role == "accountant" and setup.row.role == "accountant"
    assert out.joined_at is not None


async def test_a_suspended_member_is_reactivated(setup) -> None:
    setup.row.status = "suspended"
    out = await _patch(setup, status="active")
    assert out.status == "active"


async def test_the_same_role_sent_back_is_not_a_change(setup) -> None:
    setup.row.role = "student"
    out = await _patch(setup, status="active", role="student")
    assert out.role == "student"


async def test_a_role_they_already_hold_is_said_not_a_500(setup) -> None:
    setup.other = _Row(role="principal", user_id=setup.row.user_id)
    with pytest.raises(ConflictError, match="already has that role"):
        await _patch(setup, role="principal")
    assert setup.row.role == "teacher"


@pytest.mark.parametrize("role", ["superadmin", "admin", "Teacher", ""])
async def test_only_the_screens_roles_are_given(setup, role) -> None:
    with pytest.raises(AppError, match="Unknown role"):
        await _patch(setup, role=role)
    assert setup.row.role == "teacher"


async def test_a_principal_cannot_change_their_own_role(setup) -> None:
    setup.row.user_id = uuid.UUID(PRINCIPAL.user_id)
    setup.row.role = "principal"
    with pytest.raises(AppError, match="your own role"):
        await _patch(setup, role="teacher")
    assert setup.row.role == "principal"


async def test_an_invite_takes_only_the_screens_roles(setup) -> None:
    body = routes.RbacMemberCreate(email="x@school.edu.in", role="superadmin")
    with pytest.raises(AppError, match="Unknown role"):
        await routes.invite_rbac_member(str(uuid.uuid4()), body, SimpleNamespace(), None)


def test_the_orm_really_expires_updated_at_on_an_update() -> None:
    """The cause, checked against SQLAlchemy itself with the tenancy models' own mixin."""

    class _Base(DeclarativeBase):
        pass

    class _M(TimestampMixin, _Base):
        __tablename__ = "m"
        id: Mapped[int] = mapped_column(primary_key=True)
        role: Mapped[str] = mapped_column(String(32))

    engine = create_engine("sqlite://")
    _Base.metadata.create_all(engine)
    with Session(engine) as s:
        s.add(_M(id=1, role="teacher"))
        s.commit()
        m = s.get(_M, 1)
        assert m is not None and m.updated_at is not None
        m.role = "accountant"
        s.flush()
        assert "updated_at" in inspect(m).unloaded
        s.refresh(m)
        assert "updated_at" not in inspect(m).unloaded
