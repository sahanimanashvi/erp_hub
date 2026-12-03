"""The storage seam: what a stored ref is, who may read it, and what it may reach."""

import base64
import sys
import types

import pytest

from skolar_common import storage
from skolar_common.exceptions import ValidationError

SCHOOL_A = "11111111-1111-1111-1111-111111111111"
SCHOOL_B = "22222222-2222-2222-2222-222222222222"
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 64
PNG_B64 = base64.b64encode(PNG).decode()


@pytest.fixture
def disk(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "disk")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.delenv("STORAGE_PUBLIC_BASE_URL", raising=False)
    monkeypatch.delenv("STORAGE_LEGACY_KEYS", raising=False)
    monkeypatch.delenv("S3_PREFIX", raising=False)
    return tmp_path


@pytest.fixture
def local(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")


# ------------------------------------------------------------- looks_like_url ----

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


# ------------------------------------------------- strict base64 on the way in ----

@pytest.mark.parametrize("payload", [
    "http://127.0.0.1:8000/ready",             # the reported SSRF payload
    "https://169.254.169.254/latest/meta-data/",
    "/api/files/erp/messages/abcd",            # valid base64 alphabet, but a ref
    "not base64 at all!",
    "QUJD=",                                   # bad padding
    "",
    "   ",
])
def test_a_payload_that_is_not_a_file_is_refused(local, payload):
    with pytest.raises(ValidationError):
        storage.store_upload(raw_b64=payload, filename="a.png", content_type="image/png")


def test_local_mode_stores_the_validated_base64(local):
    assert storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png") == PNG_B64
    # A FileReader data: URL and line-wrapped base64 come out as plain base64.
    wrapped = "data:image/png;base64," + "\n".join(PNG_B64[i:i + 10] for i in range(0, len(PNG_B64), 10))
    assert storage.store_upload(raw_b64=wrapped, filename="a.png", content_type="image/png") == PNG_B64


def test_an_upload_over_the_limit_is_refused(local, monkeypatch):
    monkeypatch.setenv("STORAGE_MAX_UPLOAD_BYTES", "32")
    with pytest.raises(ValidationError):
        storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png")
    with pytest.raises(ValidationError):
        storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png", max_bytes=10)


def test_decode_upload_is_a_value_error_for_schema_validators():
    with pytest.raises(ValueError):
        storage.decode_upload("http://example.com/x")


# --------------------------------------------------------- school-scoped keys ----

def test_a_new_key_carries_the_school(disk):
    ref = storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png",
                               key_prefix="messages", school_id=SCHOOL_A)
    assert ref.startswith(f"/api/files/erp/{SCHOOL_A}/messages/") and ref.endswith(".png")
    key = storage.key_from_ref(ref)
    assert storage.key_school(key) == SCHOOL_A
    assert storage.read_stored(ref, school_id=SCHOOL_A) == PNG


def test_a_filename_cannot_add_path_segments(disk):
    ref = storage.store_upload(raw_b64=PNG_B64, filename="a.png/../../../x", content_type="image/png",
                               key_prefix="../../etc", school_id=SCHOOL_A)
    key = storage.key_from_ref(ref)
    assert ".." not in key and key.count("/") == 3
    assert key.endswith(".png")


def test_only_the_owning_school_may_read_a_key():
    key = f"erp/{SCHOOL_A}/student-documents/0f.pdf"
    assert storage.may_read_key(key, school_id=SCHOOL_A, is_superadmin=False)
    assert not storage.may_read_key(key, school_id=SCHOOL_B, is_superadmin=False)
    assert not storage.may_read_key(key, school_id=None, is_superadmin=False)
    assert storage.may_read_key(key, school_id=None, is_superadmin=True)


def test_dot_dot_cannot_borrow_another_schools_prefix():
    sneaky = f"erp/{SCHOOL_A}/../{SCHOOL_B}/messages/0f.png"
    assert storage.parse_key(sneaky) is None
    assert not storage.may_read_key(sneaky, school_id=SCHOOL_A, is_superadmin=False)
    assert storage.resolve_key(sneaky) is None


def test_legacy_keys_are_super_admin_only_unless_allowed(monkeypatch):
    monkeypatch.delenv("STORAGE_LEGACY_KEYS", raising=False)
    legacy = "erp/messages/0f.png"
    assert storage.key_school(legacy) is None
    assert not storage.may_read_key(legacy, school_id=SCHOOL_A, is_superadmin=False)
    assert storage.may_read_key(legacy, school_id=None, is_superadmin=True)
    monkeypatch.setenv("STORAGE_LEGACY_KEYS", "allow")
    assert storage.may_read_key(legacy, school_id=SCHOOL_A, is_superadmin=False)
    # Still a signed-in school member, not just anyone with a token.
    assert not storage.may_read_key(legacy, school_id=None, is_superadmin=False)


def test_read_stored_refuses_another_schools_file(disk):
    ref = storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png",
                               key_prefix="messages", school_id=SCHOOL_A)
    with pytest.raises(ValueError):
        storage.read_stored(ref, school_id=SCHOOL_B)


# ---------------------------------------------------- no fetching, ever (SSRF) ----

@pytest.mark.parametrize("ref", [
    "http://127.0.0.1:8000/ready",
    "https://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "https://example.com/redirects-to-internal",
])
def test_read_stored_never_fetches_a_url(ref, monkeypatch, local):
    calls = []
    fake = types.SimpleNamespace(get=lambda *a, **k: calls.append(a) or None,
                                 Client=lambda *a, **k: calls.append(a))
    monkeypatch.setitem(sys.modules, "httpx", fake)
    monkeypatch.delenv("S3_BUCKET", raising=False)
    monkeypatch.delenv("S3_PUBLIC_BASE_URL", raising=False)
    with pytest.raises(ValueError):
        storage.read_stored(ref)
    assert calls == []


def test_a_legacy_bucket_url_is_read_with_credentials_not_fetched(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("S3_BUCKET", "skolar")
    monkeypatch.setenv("S3_ENDPOINT_URL", "https://acct.r2.cloudflarestorage.com")
    monkeypatch.delenv("S3_PUBLIC_BASE_URL", raising=False)
    seen = []

    class Body:
        def read(self, n):
            return PNG

    class Client:
        def get_object(self, Bucket, Key):  # noqa: N803 — boto3's spelling
            seen.append((Bucket, Key))
            return {"ContentLength": len(PNG), "Body": Body()}

    monkeypatch.setattr(storage, "_client", lambda: Client())
    presigned = "https://acct.r2.cloudflarestorage.com/skolar/erp/messages/0f.png?X-Amz-Signature=abc"
    assert storage.read_stored(presigned) == PNG
    assert seen == [("skolar", "erp/messages/0f.png")]
    # Same path on somebody else's host is not ours, so it is not read at all.
    with pytest.raises(ValueError):
        storage.read_stored("https://evil.example/skolar/erp/messages/0f.png")


def test_s3_mode_hands_out_a_routed_ref_not_a_bucket_url(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("S3_BUCKET", "skolar")
    monkeypatch.setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.com")
    monkeypatch.delenv("STORAGE_PUBLIC_BASE_URL", raising=False)
    monkeypatch.delenv("S3_PREFIX", raising=False)
    put = []

    class Client:
        def put_object(self, **kw):
            put.append(kw)

        def generate_presigned_url(self, *a, **k):  # pragma: no cover — must not be used
            raise AssertionError("no presigned URLs")

    monkeypatch.setattr(storage, "_client", lambda: Client())
    ref = storage.store_upload(raw_b64=PNG_B64, filename="a.png", content_type="image/png",
                               key_prefix="messages", school_id=SCHOOL_A)
    assert ref.startswith(f"/api/files/erp/{SCHOOL_A}/messages/")
    assert put and put[0]["Key"] == ref.removeprefix("/api/files/")


# ------------------------------------------------------------------- serving ----

def test_svg_and_unknown_types_are_sandboxed_and_nothing_is_sniffed():
    svg = storage.serving_headers("image/svg+xml")
    assert svg["X-Content-Type-Options"] == "nosniff"
    assert "sandbox" in svg["Content-Security-Policy"] and "default-src 'none'" in svg["Content-Security-Policy"]
    html = storage.serving_headers("text/html")
    assert html["Content-Disposition"] == "attachment" and "sandbox" in html["Content-Security-Policy"]
    png = storage.serving_headers("image/png")
    assert png == {"X-Content-Type-Options": "nosniff", "Content-Disposition": "inline"}
