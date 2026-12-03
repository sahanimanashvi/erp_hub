"""A student's own files: judged by their bytes, and theirs alone."""

from __future__ import annotations

import base64
import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app.api.routes import tutor_files  # noqa: E402
from app.models import AiTutorFile  # noqa: E402
from skolar_common.exceptions import NotFoundError, ValidationError  # noqa: E402

PDF = b"%PDF-1.7\n" + b"0" * 64
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 64


def test_files_are_judged_by_their_bytes():
    assert tutor_files.sniff(PDF) == ("application/pdf", "pdf")
    assert tutor_files.sniff(JPEG) == ("image/jpeg", "jpg")
    assert tutor_files.sniff(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == ("image/webp", "webp")
    assert tutor_files.sniff(b"MZ\x90\x00 an exe renamed .pdf") is None


def test_a_data_url_is_accepted_and_bad_base64_is_refused():
    url = "data:application/pdf;base64," + base64.b64encode(PDF).decode()
    assert tutor_files.decode(url) == PDF
    with pytest.raises(ValidationError):
        tutor_files.decode("not base64 at all!")


def test_an_oversized_file_is_refused(monkeypatch):
    monkeypatch.setattr(tutor_files, "MAX_BYTES", 10)
    with pytest.raises(ValidationError):
        tutor_files.decode(base64.b64encode(PDF).decode())


class _Db:
    def __init__(self, row):
        self.row = row

    async def get(self, _cls, _id):
        return self.row


async def test_another_students_file_does_not_exist():
    owner, other = uuid.uuid4(), uuid.uuid4()
    row = AiTutorFile(id=uuid.uuid4(), user_id=owner)
    me = SimpleNamespace(user_id=str(owner))
    assert await tutor_files._mine(_Db(row), me, str(row.id)) is row
    with pytest.raises(NotFoundError):
        await tutor_files._mine(_Db(row), SimpleNamespace(user_id=str(other)), str(row.id))
    with pytest.raises(NotFoundError):
        await tutor_files._mine(_Db(row), me, "not-a-uuid")
