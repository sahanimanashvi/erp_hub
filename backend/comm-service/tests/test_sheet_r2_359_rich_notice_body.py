"""Principal BUG-359 (with BUG-356 to BUG-358), second round: a notice's body is
real formatting, kept safe wherever it goes.

The Notices editor is a rich-text box now (Bold makes the words bold instead of
wrapping them in ** marks), so a body can be HTML. comm-service keeps only the
allowlisted tags when it is saved (app/notice_html.py: no script, no event
handlers, no javascript: links), refuses a body with no words in it, rings the
bell with the notice's words rather than its tags, and gives every announcement
a ``body_text`` for clients that show text only (the Android app).
"""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.announcements as routes  # noqa: E402
import pytest  # noqa: E402
from app import notice_html  # noqa: E402
from app.models import Announcement  # noqa: E402
from app.schemas import AnnouncementCreate, AnnouncementOut, AnnouncementUpdate  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

RICH = (
    '<h1>Winter <b>vacation</b></h1><div style="text-align: center; color: red" onclick="steal()">School is '
    '<u>closed</u></div><script>alert(1)</script><ul><li>From 25 Dec</li><li>To 1 Jan</li></ul>'
    '<a href="javascript:alert(1)">bad</a> <a href="https://school.example/fees">fees</a>'
    '<img src="x" onerror="alert(1)"><iframe src="https://evil"></iframe>'
)


def test_only_the_allowed_tags_are_kept() -> None:
    clean = notice_html.sanitize(RICH)
    assert clean == (
        '<h3>Winter <strong>vacation</strong></h3><div style="text-align: center">School is <u>closed</u></div>'
        "<ul><li>From 25 Dec</li><li>To 1 Jan</li></ul><a>bad</a> "
        '<a href="https://school.example/fees" target="_blank" rel="noopener noreferrer">fees</a>'
    )
    for bad in ("script", "onclick", "onerror", "javascript:", "iframe", "color: red", "alert"):
        assert bad not in clean, bad


def test_plain_text_is_stored_as_typed() -> None:
    body = "Fees due on 5th.\nLate fee 2 < 5 days."
    assert notice_html.sanitize(body) == body
    assert AnnouncementCreate(title="Fees", body=body).body == body


def test_the_api_cleans_a_rich_body_on_create_and_edit() -> None:
    assert "script" not in AnnouncementCreate(title="Winter vacation", body=RICH).body
    assert AnnouncementUpdate(body="<b>Bold</b> <i>it</i>").body == "<strong>Bold</strong> <em>it</em>"
    assert AnnouncementUpdate(title="Only the title").body is None


@pytest.mark.parametrize("empty", ["<p><br></p>", "<div>&nbsp;</div>", "<p><script>x</script></p>"])
def test_a_body_with_no_words_is_not_a_notice(empty: str) -> None:
    with pytest.raises(ValidationError, match="The notice has no text"):
        AnnouncementCreate(title="Empty", body=empty)


def test_every_announcement_carries_its_words() -> None:
    out = AnnouncementOut(
        id="1", author_id="2", title="t", body="<p><strong>Hi</strong> all</p><ul><li>a</li><li>b</li></ul>",
        audience_type="school", audience_value=None, is_pinned=False, created_at=datetime.now(UTC),
    )
    assert out.model_dump()["body_text"] == "Hi all\n• a\n• b"


def test_the_bell_rings_with_words_not_tags(monkeypatch) -> None:
    rang: list[dict] = []

    class Repo:
        def __init__(self, db):
            pass

        async def create(self, **fields):
            return Announcement(id=uuid.uuid4(), created_at=datetime.now(UTC), **fields)

    async def members(db, school_id, role=None):
        return ["reader"]

    async def notify(db, **kw):
        rang.append(kw)

    monkeypatch.setattr(routes, "AnnouncementRepository", Repo)
    monkeypatch.setattr(routes, "members_of_school", members)
    monkeypatch.setattr(routes, "notify_users", notify)
    monkeypatch.setattr(routes, "active_school_id", lambda p: str(uuid.uuid4()))
    body = AnnouncementCreate(title="Winter vacation", body="<p><b>School</b> is <u>closed</u></p>")
    asyncio.run(routes.create_announcement(body, Principal(user_id=str(uuid.uuid4()), role=Role.PRINCIPAL), object()))
    assert rang and rang[0]["body"] == "School is closed"
