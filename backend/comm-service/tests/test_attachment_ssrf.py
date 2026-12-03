"""A message attachment is a file, and opening one never makes the server fetch a URL.

The reported attack: a student sent an attachment whose ``data_b64`` was
``http://127.0.0.1:8000/ready``. The schema checked only its length; in the
default (local) storage mode ``store_upload`` returned the string unchanged as
the attachment's reference; and opening the attachment ran ``read_stored``,
which saw a URL and fetched it with ``httpx.get(..., follow_redirects=True)`` —
handing the student the body of the backend's own internal endpoint.

Each link of that chain is closed and pinned here.
"""

from __future__ import annotations

import asyncio
import base64
import os
import sys
import types
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import NotFoundError  # noqa: E402

from app.api.routes import message_actions as ma  # noqa: E402
from app.schemas import AttachmentIn  # noqa: E402

PNG = base64.b64encode(bytes.fromhex("89504e470d0a1a0a") + b"\0" * 32).decode()
PDF = base64.b64encode(b"%PDF-1.7\n" + b"0" * 40).decode()


@pytest.mark.parametrize("payload", [
    "http://127.0.0.1:8000/ready",
    "https://169.254.169.254/latest/meta-data/iam/",
    "http://localhost:8000/api/erp/students",
    "/api/files/erp/messages/abcdabcdabcd",       # base64 alphabet, but a stored-file ref
    "file:///etc/passwd",
    "QUJD!!",
])
def test_a_url_or_ref_is_not_an_attachment(payload):
    with pytest.raises(ValidationError):
        AttachmentIn(file_name="a.png", content_type="image/png", data_b64=payload)


def test_a_file_must_be_the_type_it_claims():
    with pytest.raises(ValidationError):
        AttachmentIn(file_name="a.png", content_type="image/png", data_b64=PDF)
    assert AttachmentIn(file_name="a.pdf", content_type="application/pdf", data_b64=PDF).data_b64 == PDF
    # A FileReader data: URL is accepted and stored as plain base64.
    a = AttachmentIn(file_name="a.png", content_type="image/png", data_b64="data:image/png;base64," + PNG)
    assert a.data_b64 == PNG


def test_over_five_megabytes_is_refused_before_decoding():
    big = base64.b64encode(bytes.fromhex("89504e470d0a1a0a") + b"\0" * (5 * 1024 * 1024)).decode()
    with pytest.raises(ValidationError):
        AttachmentIn(file_name="a.png", content_type="image/png", data_b64=big)


def test_opening_a_planted_url_attachment_fetches_nothing(monkeypatch):
    """A row written before the fix still holds the URL; opening it is a 404,
    and no HTTP client is touched."""
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    calls: list = []
    fake_httpx = types.SimpleNamespace(get=lambda *a, **k: calls.append(a))
    monkeypatch.setitem(sys.modules, "httpx", fake_httpx)

    school = str(uuid.uuid4())
    msg = NS(id=uuid.uuid4(), school_id=school, deleted_at=None,
             attachments=[{"name": "x.png", "type": "image/png", "ref": "http://127.0.0.1:8000/ready"}])

    async def _mc(_db, _mid, _uid):
        return msg, NS()

    monkeypatch.setattr(ma, "_message_and_conversation", _mc)
    principal = NS(user_id=str(uuid.uuid4()), school_id=school)
    with pytest.raises(NotFoundError):
        asyncio.run(ma.get_attachment(str(msg.id), 0, principal=principal, db=None))
    assert calls == []


def test_an_inline_attachment_still_opens(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    school = str(uuid.uuid4())
    msg = NS(id=uuid.uuid4(), school_id=school, deleted_at=None,
             attachments=[{"name": "x.png", "type": "image/png", "ref": PNG}])

    async def _mc(_db, _mid, _uid):
        return msg, NS()

    monkeypatch.setattr(ma, "_message_and_conversation", _mc)
    out = asyncio.run(ma.get_attachment(str(msg.id), 0, principal=NS(user_id="u", school_id=school), db=None))
    assert out["data_b64"] == PNG


def test_another_schools_disk_file_is_not_opened(tmp_path, monkeypatch):
    """A ref pointing at a different school's key is refused even if the row holds it."""
    from skolar_common import storage

    monkeypatch.setenv("STORAGE_PROVIDER", "disk")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.delenv("STORAGE_PUBLIC_BASE_URL", raising=False)
    monkeypatch.delenv("S3_PREFIX", raising=False)
    theirs, mine = str(uuid.uuid4()), str(uuid.uuid4())
    ref = storage.store_upload(raw_b64=PNG, filename="x.png", content_type="image/png",
                               key_prefix="messages", school_id=theirs)
    msg = NS(id=uuid.uuid4(), school_id=mine, deleted_at=None,
             attachments=[{"name": "x.png", "type": "image/png", "ref": ref}])

    async def _mc(_db, _mid, _uid):
        return msg, NS()

    monkeypatch.setattr(ma, "_message_and_conversation", _mc)
    with pytest.raises(NotFoundError):
        asyncio.run(ma.get_attachment(str(msg.id), 0, principal=NS(user_id="u", school_id=mine), db=None))
