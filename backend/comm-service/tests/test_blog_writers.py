"""The blog editor lets in blog writers by their own login, not a shared key;
the blog's "Stay updated" box keeps addresses for the super admin.

The editor used to open with the marketing team's shared access key, so anyone
holding it could publish and no post said who wrote it. These pin the
replacement: only a login on the writers list (or the super admin) gets in, the
check is made per request so a removed writer is out at once, only the super
admin manages the list, and every save records the writer.
"""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import httpx  # noqa: E402
import pytest  # noqa: E402
from app.api.routes import blog  # noqa: E402
from app.models import BlogPost, BlogSubscriber, BlogWriter  # noqa: E402
from skolar_common.exceptions import (  # noqa: E402
    ConflictError,
    ForbiddenError,
    NotFoundError,
    TooManyRequestsError,
    ValidationError,
)
from skolar_common.rbac import Principal, Role  # noqa: E402

WRITER_ID = uuid.UUID("44444444-4444-4444-4444-444444444444")
ADMIN_ID = uuid.UUID("55555555-5555-5555-5555-555555555555")
NOW = datetime(2026, 11, 3, 10, 0, tzinfo=UTC)


class FakeSession:
    """Enough AsyncSession for the blog routes: rows by primary key, and empty
    answers for the slug and section lookups."""

    def __init__(self, *rows) -> None:
        self.rows = {(type(r), self._key(r)): r for r in rows}
        self.committed = False

    @staticmethod
    def _key(r):
        return r.user_id if isinstance(r, BlogWriter) else r.id

    async def get(self, model, key):
        return self.rows.get((model, key))

    def add(self, obj) -> None:
        self.rows[(type(obj), self._key(obj))] = obj

    async def delete(self, obj) -> None:
        self.rows.pop((type(obj), self._key(obj)), None)

    async def execute(self, _stmt):
        class Res:
            def scalar_one_or_none(self):
                return None

            def scalars(self):
                return self

            def all(self):
                return []

        return Res()

    async def flush(self) -> None:
        for obj in self.rows.values():
            if getattr(obj, "created_at", None) is None:
                obj.created_at = NOW
            if isinstance(obj, BlogPost) and obj.updated_at is None:
                obj.updated_at = NOW

    async def refresh(self, _obj) -> None:
        return None

    async def commit(self) -> None:
        self.committed = True


def _principal(user_id: uuid.UUID, *, superadmin: bool = False, email: str = "") -> Principal:
    return Principal(user_id=str(user_id), role=Role.SUPERADMIN if superadmin else None, email=email or None)


def _writer_row() -> BlogWriter:
    return BlogWriter(user_id=WRITER_ID, email="writer@skolarbot.com", full_name="Asha Rao", added_by="sa@skolarbot.com")


def _as(user_id: uuid.UUID, *, superadmin: bool = False) -> blog.Writer:
    if superadmin:
        return blog.Writer(user_id, "sa@skolarbot.com", "", True)
    return blog.Writer(user_id, "writer@skolarbot.com", "Asha Rao", False)


class FakeAuth:
    """auth-service as seen through AuthClient."""

    def __init__(self, existing: dict | None = None, down: bool = False) -> None:
        self.existing = existing
        self.down = down
        self.created: list[dict] = []

    def __call__(self, _settings):
        return self

    async def find_user(self, email):
        if self.down:
            raise httpx.ConnectError("refused")
        return self.existing

    async def create_user(self, *, email, password, full_name):
        self.created.append({"email": email, "password": password, "full_name": full_name})
        return {"id": str(uuid.UUID("66666666-6666-6666-6666-666666666666")), "email": email, "existed": False}


# ------------------------------------------------------------- who gets in

async def test_a_listed_writer_gets_in_with_a_plain_sign_in():
    w = await blog.require_writer(_principal(WRITER_ID), FakeSession(_writer_row()))
    assert (w.user_id, w.email, w.name, w.is_superadmin) == (WRITER_ID, "writer@skolarbot.com", "Asha Rao", False)


async def test_the_super_admin_gets_in_without_being_listed():
    w = await blog.require_writer(_principal(ADMIN_ID, superadmin=True, email="sa@skolarbot.com"), FakeSession())
    assert w.is_superadmin and w.email == "sa@skolarbot.com"


async def test_any_other_login_is_refused():
    # A teacher's school-scoped token is a perfectly valid sign-in — just not a writer's.
    teacher = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.TEACHER)
    with pytest.raises(ForbiddenError):
        await blog.require_writer(teacher, FakeSession(_writer_row()))


async def test_a_removed_writer_is_refused_on_the_next_request():
    db = FakeSession(_writer_row())
    await blog.remove_writer(WRITER_ID, _as(ADMIN_ID, superadmin=True), db)
    with pytest.raises(ForbiddenError):
        await blog.require_writer(_principal(WRITER_ID), db)


# ------------------------------------------------------------- managing writers

async def test_only_the_super_admin_manages_writers():
    body = blog.WriterIn(email="new@skolarbot.com", full_name="New Writer", password="long-enough")
    with pytest.raises(ForbiddenError):
        await blog.add_writer(body, _as(WRITER_ID), FakeSession())
    with pytest.raises(ForbiddenError):
        await blog.list_writers(_as(WRITER_ID), FakeSession())
    with pytest.raises(ForbiddenError):
        await blog.remove_writer(WRITER_ID, _as(WRITER_ID), FakeSession(_writer_row()))


async def test_a_new_writer_gets_a_login_with_the_password_given(monkeypatch):
    auth = FakeAuth(existing=None)
    monkeypatch.setattr(blog, "AuthClient", auth)
    db = FakeSession()
    out = await blog.add_writer(
        blog.WriterIn(email="new@skolarbot.com", full_name="New Writer", password="long-enough"),
        _as(ADMIN_ID, superadmin=True), db,
    )
    assert auth.created == [{"email": "new@skolarbot.com", "password": "long-enough", "full_name": "New Writer"}]
    assert out["existing_login"] is False and out["added_by"] == "sa@skolarbot.com"
    assert db.committed
    assert await db.get(BlogWriter, uuid.UUID(out["user_id"])) is not None


async def test_a_new_login_needs_a_real_password(monkeypatch):
    monkeypatch.setattr(blog, "AuthClient", FakeAuth(existing=None))
    with pytest.raises(ValidationError):
        await blog.add_writer(
            blog.WriterIn(email="new@skolarbot.com", full_name="New Writer", password="short"),
            _as(ADMIN_ID, superadmin=True), FakeSession(),
        )


async def test_an_existing_login_keeps_its_own_password(monkeypatch):
    existing = {"id": str(WRITER_ID), "email": "writer@skolarbot.com", "full_name": "Asha"}
    auth = FakeAuth(existing=existing)
    monkeypatch.setattr(blog, "AuthClient", auth)
    out = await blog.add_writer(
        blog.WriterIn(email="writer@skolarbot.com", full_name="Asha Rao", password="ignored-anyway"),
        _as(ADMIN_ID, superadmin=True), FakeSession(),
    )
    assert auth.created == []
    assert out["existing_login"] is True and out["user_id"] == str(WRITER_ID)


async def test_adding_the_same_writer_twice_says_so(monkeypatch):
    monkeypatch.setattr(blog, "AuthClient", FakeAuth(existing={"id": str(WRITER_ID), "email": "writer@skolarbot.com"}))
    with pytest.raises(ConflictError):
        await blog.add_writer(
            blog.WriterIn(email="writer@skolarbot.com", full_name="Asha Rao"),
            _as(ADMIN_ID, superadmin=True), FakeSession(_writer_row()),
        )


async def test_sign_in_service_down_is_a_clear_error_not_a_crash(monkeypatch):
    monkeypatch.setattr(blog, "AuthClient", FakeAuth(down=True))
    with pytest.raises(blog._AuthUnavailable) as exc:
        await blog.add_writer(
            blog.WriterIn(email="new@skolarbot.com", full_name="New Writer", password="long-enough"),
            _as(ADMIN_ID, superadmin=True), FakeSession(),
        )
    assert exc.value.status_code == 502


async def test_removing_someone_who_is_not_a_writer_is_a_404():
    with pytest.raises(NotFoundError):
        await blog.remove_writer(uuid.uuid4(), _as(ADMIN_ID, superadmin=True), FakeSession())


# ------------------------------------------------------------- posts record the writer

async def test_a_new_post_records_its_writer_and_is_signed_by_them():
    db = FakeSession()
    out = await blog.create_post(blog.PostIn(title="Attendance in one tap", body="Text."), _as(WRITER_ID), db)
    post = await db.get(BlogPost, uuid.UUID(out["id"]))
    assert (post.created_by, post.updated_by) == (WRITER_ID, WRITER_ID)
    assert out["created_by_email"] == out["updated_by_email"] == "writer@skolarbot.com"
    assert out["author_name"] == "Asha Rao"


async def test_a_typed_byline_wins_and_an_edit_records_the_editor():
    db = FakeSession()
    out = await blog.create_post(
        blog.PostIn(title="Fees online", body="Text.", author_name="Skolar team"), _as(WRITER_ID), db,
    )
    assert out["author_name"] == "Skolar team"
    edited = await blog.update_post(
        uuid.UUID(out["id"]), blog.PostIn(title="Fees online", body="More text.", author_name="Skolar team"),
        _as(ADMIN_ID, superadmin=True), db,
    )
    assert edited["created_by_email"] == "writer@skolarbot.com"
    assert edited["updated_by_email"] == "sa@skolarbot.com"


def test_readers_never_see_the_writers_emails():
    post = BlogPost(id=uuid.uuid4(), slug="a", title="A", excerpt="", body="x", section_id=None, cover_image="",
                    author_name="", author_role="", tags=[], status="published", featured=False,
                    published_at=NOW, updated_at=NOW, created_by_email="writer@skolarbot.com")
    public = blog._post_json(post, {}, body=True)
    assert "writer@skolarbot.com" not in str(public)


# ------------------------------------------------------------- newsletter box

class _Req:
    def __init__(self, ip: str) -> None:
        self.headers = {"x-forwarded-for": ip}
        self.client = None


def _subscribers(db: FakeSession) -> list[BlogSubscriber]:
    return [r for (model, _), r in db.rows.items() if model is BlogSubscriber]


async def test_subscribing_keeps_the_address_lower_cased():
    db = FakeSession()
    out = await blog.subscribe(blog.SubscribeIn(email="  Principal@School.IN ", source_path="/blog"), _Req("10.0.0.1"), db)
    assert out == {"ok": True}
    assert [s.email for s in _subscribers(db)] == ["principal@school.in"]


async def test_a_bot_filling_the_honeypot_is_told_ok_and_stored_nowhere():
    db = FakeSession()
    out = await blog.subscribe(blog.SubscribeIn(email="bot@spam.io", website="http://spam"), _Req("10.0.0.2"), db)
    assert out == {"ok": True} and _subscribers(db) == []


async def test_a_bad_address_is_refused():
    with pytest.raises(ValidationError):
        await blog.subscribe(blog.SubscribeIn(email="not-an-email"), _Req("10.0.0.3"), FakeSession())


async def test_one_address_cannot_flood_the_box():
    db = FakeSession()
    for i in range(blog._SUBSCRIBE_MAX_PER_WINDOW):
        await blog.subscribe(blog.SubscribeIn(email=f"p{i}@school.in"), _Req("10.0.0.4"), db)
    with pytest.raises(TooManyRequestsError):
        await blog.subscribe(blog.SubscribeIn(email="one-more@school.in"), _Req("10.0.0.4"), db)


async def test_only_the_super_admin_sees_or_removes_subscribers():
    with pytest.raises(ForbiddenError):
        await blog.list_subscribers(_as(WRITER_ID), FakeSession())
    with pytest.raises(ForbiddenError):
        await blog.remove_subscriber(uuid.uuid4(), _as(WRITER_ID), FakeSession())
