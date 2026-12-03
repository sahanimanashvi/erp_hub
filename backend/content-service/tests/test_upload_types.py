"""Which uploads the content library accepts, whatever the browser called them."""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/x")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789")

import pytest  # noqa: E402

from app import storage  # noqa: E402


@pytest.mark.parametrize(
    "sent", ["application/zip", "application/x-zip-compressed", "application/x-zip", "multipart/x-zip"])
def test_a_zip_is_a_zip_whatever_the_browser_calls_it(sent):
    assert storage.resolve_mime(sent, "chapter-1.zip") == "application/zip"


@pytest.mark.parametrize(
    "sent", ["text/markdown", "text/x-markdown", "", None, "application/octet-stream"])
def test_markdown_is_accepted_with_or_without_a_type(sent):
    assert storage.resolve_mime(sent, "notes.md") == "text/markdown"


def test_an_untyped_file_is_judged_by_its_extension():
    assert storage.resolve_mime("", "book.PDF") == "application/pdf"
    assert storage.resolve_mime("application/octet-stream", "slides.pptx") == (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    assert storage.resolve_mime("", "photo.jpeg") == "image/jpeg"


def test_parameters_and_case_do_not_matter():
    assert storage.resolve_mime("Text/Plain; charset=utf-8", "a.txt") == "text/plain"
    assert storage.resolve_mime("image/jpg", "a.jpg") == "image/jpeg"


def test_a_specific_type_not_on_the_list_is_still_refused():
    # The extension is only asked when the browser named no type: an HTML page
    # renamed notes.md must not be stored and served back as Markdown.
    assert storage.resolve_mime("text/html", "notes.md") is None
    assert storage.resolve_mime("application/x-msdownload", "setup.zip") is None


def test_an_untyped_file_with_an_unknown_extension_is_refused():
    assert storage.resolve_mime("", "virus.exe") is None
    assert storage.resolve_mime("application/octet-stream", "no-extension") is None
    assert storage.resolve_mime("", None) is None


def test_every_resolved_type_is_one_the_bank_allows():
    for name in ("a.pdf", "a.png", "a.jpg", "a.jpeg", "a.webp", "a.txt", "a.md", "a.markdown",
                 "a.doc", "a.docx", "a.ppt", "a.pptx", "a.zip"):
        assert storage.resolve_mime("", name) in storage.ALLOWED
