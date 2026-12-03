"""`looks_like_url` decides whether a stored ref is a URL or inline base64."""

from skolar_common import storage


def test_absolute_and_minted_refs_are_urls():
    assert storage.looks_like_url("https://bucket.s3.amazonaws.com/a.jpg")
    assert storage.looks_like_url("/api/files/schools/1/a.jpg")


def test_inline_base64_is_not_a_url():
    # "/" is in the base64 alphabet and every JPEG encodes to "/9j/…". Treating
    # a leading slash as "URL" 404'd every inline JPEG on a school's website.
    assert not storage.looks_like_url("/9j/4AAQSkZJRgABAQAASABIAAD/4QNeRXhpZg")
    assert not storage.looks_like_url("iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB")


def test_empty_is_not_a_url():
    assert not storage.looks_like_url("") and not storage.looks_like_url(None)


def test_a_custom_root_relative_base_is_honoured(monkeypatch):
    monkeypatch.setenv("STORAGE_PUBLIC_BASE_URL", "/media")
    assert storage.looks_like_url("/media/a.jpg")
