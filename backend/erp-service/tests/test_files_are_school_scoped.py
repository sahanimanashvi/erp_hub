"""GET /api/files/{key} serves a file only to the school that owns it.

The route used to check only that the caller was signed in, and keys were
``erp/<kind>/<uuid>`` — nothing tied a file to a school, so any signed-in user of
any school could download another school's student documents by address. Keys
are now ``erp/<school_id>/<kind>/<uuid>`` and the route compares that school with
the caller's token.

Also pinned: every served file is ``nosniff``, and SVG / unknown types carry a
sandboxing CSP, so nothing uploaded can run script on the app's origin
(including the public site-media route).
"""

from __future__ import annotations

import asyncio
import base64
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402

from app.api.routes import files as files_route  # noqa: E402
from app.api.routes import site as site_route  # noqa: E402
from skolar_common import storage  # noqa: E402
from skolar_common.exceptions import NotFoundError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

A, B = str(uuid.uuid4()), str(uuid.uuid4())
PDF = base64.b64encode(b"%PDF-1.7\n" + b"x" * 64).decode()
SVG = base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').decode()


def _who(school, role=Role.PARENT):
    return Principal(user_id=str(uuid.uuid4()), school_id=school, role=role)


@pytest.fixture
def disk(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "disk")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.delenv("STORAGE_PUBLIC_BASE_URL", raising=False)
    monkeypatch.delenv("STORAGE_LEGACY_KEYS", raising=False)
    monkeypatch.delenv("S3_PREFIX", raising=False)
    return tmp_path


def _get(key, principal):
    return asyncio.run(files_route.get_file(key, principal=principal))


def _store(school, b64=PDF, name="tc.pdf", ctype="application/pdf"):
    ref = storage.store_upload(raw_b64=b64, filename=name, content_type=ctype,
                               key_prefix="student-documents", school_id=school)
    return ref.removeprefix("/api/files/")


def test_the_owning_school_gets_its_file(disk):
    key = _store(A)
    assert key.startswith(f"erp/{A}/student-documents/")
    res = _get(key, _who(A))
    assert res.headers["x-content-type-options"] == "nosniff"
    assert Path(res.path).read_bytes().startswith(b"%PDF")


def test_another_school_gets_a_404_not_the_file(disk):
    key = _store(A)
    with pytest.raises(NotFoundError):
        _get(key, _who(B, Role.PRINCIPAL))


def test_a_token_with_no_school_gets_nothing(disk):
    key = _store(A)
    with pytest.raises(NotFoundError):
        _get(key, Principal(user_id="u"))


def test_the_super_admin_may_read_any_school(disk):
    key = _store(A)
    assert _get(key, Principal(user_id="sa", role=Role.SUPERADMIN)).status_code == 200


def test_dot_dot_through_ones_own_school_is_refused(disk):
    theirs = _store(B)
    sneaky = f"erp/{A}/../{theirs.split('/', 1)[1]}"
    with pytest.raises(NotFoundError):
        _get(sneaky, _who(A))


def test_legacy_keys_are_not_served_to_schools_by_default(disk, monkeypatch):
    legacy = disk / "erp" / "messages" / "0f.pdf"
    legacy.parent.mkdir(parents=True)
    legacy.write_bytes(b"%PDF-1.4")
    with pytest.raises(NotFoundError):
        _get("erp/messages/0f.pdf", _who(A))
    assert _get("erp/messages/0f.pdf", Principal(user_id="sa", role=Role.SUPERADMIN)).status_code == 200
    monkeypatch.setenv("STORAGE_LEGACY_KEYS", "allow")
    assert _get("erp/messages/0f.pdf", _who(A)).status_code == 200


def test_local_mode_serves_nothing(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    with pytest.raises(NotFoundError):
        _get(f"erp/{A}/x/0f.pdf", _who(A))


def test_an_uploaded_svg_cannot_script_the_origin(disk):
    key = _store(A, SVG, "logo.svg", "image/svg+xml")
    res = _get(key, _who(A))
    assert res.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in res.headers["content-security-policy"]
    assert "default-src 'none'" in res.headers["content-security-policy"]


def test_an_uploaded_html_file_is_an_attachment(disk):
    html = base64.b64encode(b"<script>alert(document.cookie)</script>").decode()
    key = _store(A, html, "x.html", "text/html")
    res = _get(key, _who(A))
    assert res.headers["content-disposition"] == "attachment"
    assert "sandbox" in res.headers["content-security-policy"]


# --------------------------------------------------------- public site media ----

class _DB:
    def __init__(self, row):
        self.row = row

    async def execute(self, _stmt):
        return NS(scalar_one_or_none=lambda: self.row)


def test_public_site_svg_is_sandboxed_and_nosniff(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    row = NS(id=uuid.uuid4(), school_id=A, storage_key=SVG, content_type="image/svg+xml")
    res = asyncio.run(site_route.media_bytes(str(row.id), db=_DB(row)))
    assert res.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in res.headers["content-security-policy"]
    assert "default-src 'none'" in res.headers["content-security-policy"]


def test_public_site_png_is_inline_and_nosniff(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    png = base64.b64encode(bytes.fromhex("89504e470d0a1a0a")).decode()
    row = NS(id=uuid.uuid4(), school_id=A, storage_key=png, content_type="image/png")
    res = asyncio.run(site_route.media_bytes(str(row.id), db=_DB(row)))
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["content-disposition"] == "inline"
    assert "content-security-policy" not in res.headers


def test_public_site_media_on_disk_is_served_from_its_own_school_only(disk):
    ref = storage.store_upload(raw_b64=SVG, filename="logo.svg", content_type="image/svg+xml",
                               key_prefix="site", school_id=A)
    mine = NS(id=uuid.uuid4(), school_id=A, storage_key=ref, content_type="image/svg+xml")
    assert asyncio.run(site_route.media_bytes(str(mine.id), db=_DB(mine))).body.startswith(b"<svg")
    # A row in school B pointing at school A's key is not followed.
    planted = NS(id=uuid.uuid4(), school_id=B, storage_key=ref, content_type="image/svg+xml")
    with pytest.raises(NotFoundError):
        asyncio.run(site_route.media_bytes(str(planted.id), db=_DB(planted)))
    # And the library hands the public site the /raw address, not the private one.
    out = site_route._media_out(NS(**{**mine.__dict__, "filename": "logo.svg", "size_bytes": 1,
                                       "width": None, "height": None, "alt_text": None}))
    assert out.url == f"/api/erp/site/media/{mine.id}/raw"
