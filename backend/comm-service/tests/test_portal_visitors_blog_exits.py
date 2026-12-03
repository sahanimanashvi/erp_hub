"""The portal pop-up (name, email or phone, who you are) and the blog's
"why are you leaving?" form.

Both are public, so what matters is what they refuse: no name, neither email
nor phone, a bad email or phone, no "I am a", an unknown
portal, a reason not on the list, "Something else" with nothing typed, a bot
filling the honeypot (accepted, nothing stored), and too many from one IP.
"""

from __future__ import annotations

import asyncio
import os

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes import visitors  # noqa: E402
from app.api.routes.visitors import BlogExitIn, PortalVisitorIn  # noqa: E402
from app.models import BlogExitFeedback, PortalVisitor  # noqa: E402
from skolar_common.exceptions import TooManyRequestsError, ValidationError  # noqa: E402
from starlette.requests import Request  # noqa: E402


class _Db:
    def __init__(self):
        self.added, self.commits = [], 0

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        self.commits += 1


def _req(ip: str = "5.6.7.8") -> Request:
    return Request({"type": "http", "method": "POST", "path": "/", "client": ("127.0.0.1", 1),
                    "headers": [(b"x-forwarded-for", ip.encode())]})


@pytest.fixture(autouse=True)
def _fresh_limits():
    visitors._hits.clear()
    yield
    visitors._hits.clear()


def _visit(db, **kw):
    defaults = {"name": "Asha  Rao", "email": "Head@School.in", "role": "principal",
                "portal": "principal", "path": "/app/login"}
    body = PortalVisitorIn(**{**defaults, **kw})
    return asyncio.run(visitors.add_portal_visitor(body, _req(), db))


def _exit(db, ip="5.6.7.8", **kw):
    body = BlogExitIn(**{"slug": "ai-in-class", "reason": "too_long", **kw})
    return asyncio.run(visitors.add_blog_exit(body, _req(ip), db))


def test_portal_visitor_is_stored_lower_cased():
    db = _Db()
    assert _visit(db) == {"ok": True}
    [row] = db.added
    assert isinstance(row, PortalVisitor)
    assert (row.email, row.portal, row.path) == ("head@school.in", "principal", "/app/login")
    assert (row.name, row.role, row.phone) == ("Asha Rao", "principal", "")
    assert db.commits == 1


@pytest.mark.parametrize("email", [
    "Asha.Rao@school.co.in", "head+demo@gmail.com", "x_y@my-school.edu",
])
def test_ordinary_emails_are_accepted(email):
    db = _Db()
    _visit(db, email=email)
    assert db.added[0].email == email.lower()


def test_a_phone_number_will_do_instead_of_an_email():
    db = _Db()
    _visit(db, email="", phone="+91 98765-43210", role="Teacher")
    row = db.added[0]
    assert (row.email, row.phone, row.role) == ("", "9876543210", "teacher")


@pytest.mark.parametrize("kw", [
    {"name": "   "},                      # no name
    {"email": "", "phone": ""},           # neither email nor phone
    {"email": "", "phone": "12345"},      # not a phone number
    {"role": ""},                         # no "I am a"
    {"role": "student"},                  # not on the list
    {"email": "abc@gmail"},               # no ending
    {"email": "a@b.c"},                   # one-letter ending
    {"email": "name@@school.com"},        # two @
    {"email": "name @school.com"},        # a space
])
def test_the_required_fields_are_required(kw):
    db = _Db()
    with pytest.raises(ValidationError):
        _visit(db, **kw)
    assert db.added == []


@pytest.mark.parametrize("portal", sorted(visitors.PORTALS))
def test_every_portal_is_accepted(portal):
    db = _Db()
    _visit(db, portal=portal)
    assert db.added[0].portal == portal


def test_portal_visitor_bad_email_or_portal_is_refused():
    db = _Db()
    with pytest.raises(ValidationError):
        _visit(db, email="not-an-email")
    with pytest.raises(ValidationError):
        _visit(db, portal="website")
    assert db.added == []


def test_portal_visitor_honeypot_stores_nothing():
    db = _Db()
    assert _visit(db, website="http://spam.example") == {"ok": True}
    assert db.added == []


def test_portal_visitor_is_rate_limited_per_ip():
    db = _Db()
    for _ in range(visitors._MAX_PER_WINDOW):
        _visit(db)
    with pytest.raises(TooManyRequestsError):
        _visit(db)
    assert len(db.added) == visitors._MAX_PER_WINDOW


def test_blog_exit_is_stored_with_its_post():
    db = _Db()
    assert _exit(db, detail="  too many words  ") == {"ok": True}
    [row] = db.added
    assert isinstance(row, BlogExitFeedback)
    assert (row.post_slug, row.reason, row.detail) == ("ai-in-class", "too_long", "too many words")


def test_blog_exit_reason_must_be_on_the_list():
    db = _Db()
    with pytest.raises(ValidationError):
        _exit(db, reason="hacked")
    assert db.added == []


def test_something_else_needs_words():
    db = _Db()
    with pytest.raises(ValidationError):
        _exit(db, reason="other", detail="   ")
    _exit(db, reason="other", detail="Needed it in Hindi")
    assert db.added[0].detail == "Needed it in Hindi"


def test_blog_exit_honeypot_and_limit():
    db = _Db()
    assert _exit(db, website="x") == {"ok": True}
    assert db.added == []
    for _ in range(visitors._MAX_PER_WINDOW):
        _exit(db, ip="9.9.9.9")
    with pytest.raises(TooManyRequestsError):
        _exit(db, ip="9.9.9.9")
    # A different IP, and the portal pop-up's own budget, are untouched.
    _exit(db, ip="1.1.1.1")
    assert _visit(db) == {"ok": True}
