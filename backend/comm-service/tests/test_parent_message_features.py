"""Parent BUG-060 to BUG-068: previews, attachments, edit/delete within 15
minutes, and each participant's archive / mute / unread."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError, ForbiddenError  # noqa: E402

from app import message_view as mv  # noqa: E402
from app.api.routes import message_actions as ma  # noqa: E402
from app.schemas import AttachmentIn, MessageCreate  # noqa: E402

ME, THEM = str(uuid.uuid4()), str(uuid.uuid4())


def _msg(**kw):
    base = dict(id=uuid.uuid4(), conversation_id=uuid.uuid4(), sender_id=ME, body="Hello", read_at=None,
                created_at=datetime.now(UTC), attachments=[], edited_at=None, deleted_at=None)
    base.update(kw)
    return NS(**base)


def test_preview_lines():
    assert mv.preview("  See you\\n tomorrow ", [], False).startswith("See you")
    assert mv.preview("", [{"type": "image/png"}], False) == "Photo"
    assert mv.preview("", [{"type": "application/pdf"}, {"type": "image/png"}], False) == "2 files"
    assert mv.preview("secret", [], True) == "Message deleted"


def test_a_deleted_message_shows_nothing_of_itself():
    out = mv.message_out(_msg(body="", deleted_at=datetime.now(UTC),
                              attachments=[{"name": "a.png", "type": "image/png", "size": 3, "ref": "QUJD"}]))
    assert out.body == "" and out.attachments == [] and out.deleted_at is not None


def test_attachments_are_listed_without_their_bytes():
    out = mv.message_out(_msg(attachments=[{"name": "a.pdf", "type": "application/pdf", "size": 10, "ref": "QUJD"}]))
    assert out.attachments[0].name == "a.pdf" and not hasattr(out.attachments[0], "ref")


def test_edit_window_and_ownership():
    assert mv.edit_problem(_msg(), ME) is None
    assert "own" in mv.edit_problem(_msg(), THEM)
    old = _msg(created_at=datetime.now(UTC) - timedelta(minutes=16))
    assert "15 minutes" in mv.edit_problem(old, ME)
    assert "deleted" in mv.edit_problem(_msg(deleted_at=datetime.now(UTC)), ME)


def test_what_a_message_may_carry():
    with pytest.raises(ValidationError):
        MessageCreate(body="  ")
    # A real PNG header: an attachment must be the type it says it is.
    png = "iVBORw0KGgoAAAANSUhEUg=="
    MessageCreate(body="", attachments=[AttachmentIn(file_name="a.png", content_type="image/png", data_b64=png)])
    with pytest.raises(ValidationError):
        AttachmentIn(file_name="a.exe", content_type="application/x-msdownload", data_b64="QUJD")
    with pytest.raises(ValidationError):
        AttachmentIn(file_name="big.pdf", content_type="application/pdf", data_b64="A" * (7 * 1024 * 1024))


class _Repo:
    def __init__(self, obj):
        self.obj = obj

    async def get(self, _id):
        return self.obj

    async def update(self, obj, **changes):
        for k, v in changes.items():
            setattr(obj, k, v)
        return obj


def test_the_server_enforces_the_window(monkeypatch):
    conv = NS(id=uuid.uuid4(), participant_a=ME, participant_b=THEM, archived_a=False, muted_a=False, unread_a=False)
    old = _msg(created_at=datetime.now(UTC) - timedelta(minutes=20))
    monkeypatch.setattr(ma, "MessageRepository", lambda db: _Repo(old))
    monkeypatch.setattr(ma, "ConversationRepository", lambda db: _Repo(conv))
    who = NS(user_id=ME)
    with pytest.raises(AppError):
        asyncio.run(ma.delete_message(str(old.id), principal=who, db=None))
    with pytest.raises(ForbiddenError):
        asyncio.run(ma.edit_message(str(old.id), ma.MessageEdit(body="x"), principal=NS(user_id=str(uuid.uuid4())), db=None))


def test_prefs_are_the_callers_own(monkeypatch):
    conv = NS(id=uuid.uuid4(), participant_a=ME, participant_b=THEM,
              archived_a=False, archived_b=False, muted_a=False, muted_b=False, unread_a=False, unread_b=False)
    monkeypatch.setattr(ma, "ConversationRepository", lambda db: _Repo(conv))
    asyncio.run(ma.set_prefs(str(conv.id), ma.ConversationPrefs(archived=True, muted=True), principal=NS(user_id=THEM), db=None))
    assert conv.archived_b and conv.muted_b and not conv.archived_a and not conv.muted_a


def test_the_migration_is_additive_and_after_0010():
    src = (_HERE.parents[1] / "alembic" / "versions" / "0011_message_features.py").read_text()
    assert 'down_revision = "0010_blog_subscribers"' in src
    assert "ADD COLUMN IF NOT EXISTS" in src and "DROP TABLE" not in src
