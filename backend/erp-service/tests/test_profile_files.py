"""Uploaded files leave the database row on the way in.

The default (``STORAGE_PROVIDER=local``) must stay a no-op: this seam ships
inert, exactly like the payment-gateway one, and only starts moving bytes when an
operator configures somewhere to move them to.
"""

from __future__ import annotations

import base64
import importlib
import json

import pytest
from skolar_common import storage

PNG = "data:image/png;base64,"
BIG = base64.b64encode(b"\x89PNG" + b"Y" * 20_000).decode()


@pytest.fixture
def disk(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "disk")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.delenv("STORAGE_PUBLIC_BASE_URL", raising=False)
    return tmp_path


@pytest.fixture
def pf():
    import app.profile_files as m
    return importlib.reload(m)


# ------------------------------------------------------------ inert by default ----

def test_local_mode_changes_nothing_at_all(monkeypatch, pf):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")
    profile = {"photoUrl": PNG + BIG}
    assert pf.externalize(profile) is profile      # same object: no copy, no IO


# ------------------------------------------------------------------- disk mode ----

def test_an_inlined_photo_becomes_a_url_and_a_file(disk, pf):
    out = pf.externalize({"photoUrl": PNG + BIG})
    assert out["photoUrl"].startswith("/api/files/")
    stored = storage.resolve_key(out["photoUrl"].removeprefix("/api/files/"))
    assert stored is not None
    assert stored.read_bytes() == base64.b64decode(BIG)


def test_the_row_shrinks_by_the_size_of_the_file(disk, pf):
    profile = {"photoUrl": PNG + BIG}
    before = len(json.dumps(profile))
    after = len(json.dumps(pf.externalize(profile)))
    assert before > 20_000 and after < 200


def test_documents_nested_in_a_list_are_found(disk, pf):
    out = pf.externalize({"documents": [{"name": "id.png", "url": PNG + BIG}]})
    assert out["documents"][0]["url"].startswith("/api/files/")
    assert out["documents"][0]["name"] == "id.png"      # the real filename survives


def test_the_uploaders_filename_sets_the_extension(disk, pf):
    out = pf.externalize({"documents": [{"name": "offer.pdf", "url": PNG + BIG}]})
    assert out["documents"][0]["url"].endswith(".pdf")


def test_an_unknown_key_holding_a_file_is_handled_too(disk, pf):
    """Shape-driven, not a list of known keys — a new field cannot reopen the hole."""
    out = pf.externalize({"signatureImage": PNG + BIG})
    assert out["signatureImage"].startswith("/api/files/")


def test_small_data_uris_are_left_embedded(disk, pf):
    """A 1x1 spacer is not worth a file on disk and a round trip to fetch it."""
    tiny = PNG + "iVBORw0KGgo="
    assert pf.externalize({"icon": tiny})["icon"] == tiny


def test_plain_values_pass_through_untouched(disk, pf):
    p = {"department": "Science", "age": 41, "active": True, "tags": ["a", "b"],
         "photoUrl": "https://cdn.example.com/x.jpg", "nothing": None}
    assert pf.externalize(p) == p


def test_running_twice_does_not_store_the_file_twice(disk, pf):
    once = pf.externalize({"photoUrl": PNG + BIG})
    twice = pf.externalize(dict(once))
    assert twice["photoUrl"] == once["photoUrl"]
    assert len(list(disk.rglob("*.png"))) == 1


def test_a_deeply_nested_payload_cannot_recurse_forever(disk, pf):
    """Profiles come from a POST body; an unbounded walk is a denial of service."""
    node: dict = {"url": PNG + BIG}
    for _ in range(50):
        node = {"child": node}
    pf.externalize(node)          # must return, not blow the stack


def test_empty_and_none_are_safe(disk, pf):
    assert pf.externalize(None) is None
    assert pf.externalize({}) == {}


# -------------------------------------------------------------------- the root ----

def test_a_key_cannot_climb_out_of_the_storage_root(disk):
    assert storage.resolve_key("../../etc/passwd") is None
    assert storage.resolve_key("/etc/passwd") is None
    assert storage.resolve_key("a/../../../etc/passwd") is None


def test_a_missing_key_is_simply_absent(disk):
    assert storage.resolve_key("erp/profiles/deadbeef.png") is None
