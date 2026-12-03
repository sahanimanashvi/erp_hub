"""Object-storage seam for ERP file uploads (documents, attachments, materials).

Two backends behind one call, selected by ``STORAGE_PROVIDER`` env — exactly the
"flow now, credentials later" pattern (mirrors the payment-gateway seam):

* ``local`` (DEFAULT) — no external service. ``store_upload`` returns the base64
  payload unchanged, so files stay embedded as data-URLs in the DB exactly as
  today. Nothing to configure; existing behaviour is untouched. This is the mode
  that made a page of 100 staff 215 KB, of which 177 KB was other people's
  attachments: prefer ``disk`` or ``s3`` anywhere real.
* ``disk`` — the same idea as s3 with no account to open. Bytes are written under
  ``STORAGE_DIR`` and the reference becomes a URL served by the files route
  (``/api/files/<key>``), which requires a signed-in caller. Good enough for a
  single box, and it gets the blobs out of the database, which is the thing that
  actually matters.
* ``s3`` — an S3-compatible bucket (AWS S3 / Cloudflare R2 / Utho). ``store_upload``
  decodes the base64, uploads the bytes under a key, and returns a public https
  URL. Requires boto3 (in requirements) + the env below.

Enabling disk (no credentials needed):
    STORAGE_PROVIDER=disk
    STORAGE_DIR=/var/lib/skolar/uploads      # default: ./var/uploads
    STORAGE_PUBLIC_BASE_URL=/api/files       # default; must match the files route

Enabling S3 (provide these later, then set ``STORAGE_PROVIDER=s3``):
    STORAGE_PROVIDER=s3
    S3_BUCKET=<bucket>
    S3_REGION=<region>                 # e.g. us-east-1 / auto (R2)
    S3_ENDPOINT_URL=<endpoint>         # e.g. https://<acct>.r2.cloudflarestorage.com
    S3_ACCESS_KEY_ID=<key>
    S3_SECRET_ACCESS_KEY=<secret>
    S3_PUBLIC_BASE_URL=<cdn-or-bucket-url>   # optional; else a presigned URL is returned
    S3_PREFIX=erp                      # optional key prefix

Frontend note: in ``local`` mode a stored ref is raw base64 (download rebuilds a
data: URL); in ``s3`` mode it is an https URL (download can use it directly).
``looks_like_url`` lets a caller/endpoint tell them apart.
"""

from __future__ import annotations

import base64
import logging
import os
import uuid
from functools import lru_cache
from pathlib import Path

log = logging.getLogger("skolar.storage")

_EXT = {
    "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg",
    "image/webp": ".webp", "image/gif": ".gif", "text/plain": ".txt",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
}


def provider() -> str:
    return (os.getenv("STORAGE_PROVIDER") or "local").strip().lower()


def enabled() -> bool:
    """True when uploads go somewhere OTHER than back into the database row."""
    p = provider()
    return (p == "s3" and bool(os.getenv("S3_BUCKET"))) or p == "disk"


def disk_root() -> Path:
    """Where the ``disk`` provider keeps its files."""
    return Path(os.getenv("STORAGE_DIR") or "var/uploads").expanduser().resolve()


def public_base() -> str:
    return (os.getenv("STORAGE_PUBLIC_BASE_URL") or "/api/files").rstrip("/")


def resolve_key(key: str) -> Path | None:
    """The on-disk path for a stored key, or None if the key escapes the root.

    The guard is the point. ``key`` arrives from a URL, so without resolving and
    re-checking containment, ``../../etc/passwd`` is a file-read primitive.
    """
    root = disk_root()
    try:
        path = (root / key).resolve()
    except (OSError, ValueError):
        return None
    if root not in path.parents and path != root:
        return None
    return path if path.is_file() else None


def looks_like_url(ref: str | None) -> bool:
    # A disk reference is root-relative ("/api/files/..."), not absolute, so the
    # check cannot be "starts with http" alone or every disk-stored file would be
    # mistaken for raw base64 and re-encoded on the way out.
    #
    # But it cannot be "starts with /" either: "/" is in the base64 alphabet,
    # and every JPEG encodes to "/9j/…". That version classed every JPEG still
    # stored inline as a URL — the media list handed the browser a megabyte of
    # base64 as an <img src>, and /site/media/{id}/raw answered 404 for all 18
    # images on Green Valley's site. A root-relative ref is one WE minted, so it
    # starts with the public base we mint them under (or, for a base that is an
    # absolute URL, was already caught by the http check).
    if not ref:
        return False
    if ref.startswith(("http://", "https://")):
        return True
    base = public_base()
    roots = {"/api/files/"}
    if base.startswith("/"):
        roots.add(base + "/")
    return ref.startswith(tuple(roots))


@lru_cache(maxsize=1)
def _client():
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3",
        region_name=os.getenv("S3_REGION") or "us-east-1",
        endpoint_url=os.getenv("S3_ENDPOINT_URL") or None,
        aws_access_key_id=os.getenv("S3_ACCESS_KEY_ID"),
        aws_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY"),
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def _key(filename: str, content_type: str, prefix: str) -> str:
    ext = ""
    if "." in (filename or ""):
        ext = "." + filename.rsplit(".", 1)[-1].lower()
    ext = ext or _EXT.get(content_type, "")
    root = os.getenv("S3_PREFIX", "erp").strip("/")
    return f"{root}/{prefix}/{uuid.uuid4().hex}{ext}"


def store_upload(*, raw_b64: str, filename: str, content_type: str, key_prefix: str = "uploads") -> str:
    """Persist an uploaded file and return a stored reference.

    ``local`` (default): returns ``raw_b64`` unchanged (embedded as today).
    ``s3``: uploads the bytes and returns a public https URL.

    Blocking (boto3) on the S3 path — call via ``asyncio.to_thread`` from async
    handlers. On the ``local`` path it does no IO and is safe to call inline.
    """
    if not enabled():
        return raw_b64

    if provider() == "disk":
        try:
            data = base64.b64decode(raw_b64)
            key = _key(filename, content_type, key_prefix)
            path = disk_root() / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            return f"{public_base()}/{key}"
        except Exception:  # noqa: BLE001 — never lose an upload to a disk hiccup
            log.exception("disk write failed; falling back to embedded storage")
            return raw_b64

    try:
        data = base64.b64decode(raw_b64)
        key = _key(filename, content_type, key_prefix)
        _client().put_object(
            Bucket=os.environ["S3_BUCKET"], Key=key, Body=data,
            ContentType=content_type or "application/octet-stream",
        )
        base = os.getenv("S3_PUBLIC_BASE_URL")
        if base:
            return f"{base.rstrip('/')}/{key}"
        return _client().generate_presigned_url(
            "get_object", Params={"Bucket": os.environ["S3_BUCKET"], "Key": key},
            ExpiresIn=7 * 24 * 3600,
        )
    except Exception:  # noqa: BLE001 — never lose an upload to a storage hiccup
        log.exception("S3 upload failed; falling back to embedded storage")
        return raw_b64


def read_stored(ref: str) -> bytes:
    """The bytes behind a reference ``store_upload`` returned, whatever the backend.

    Inline base64 (``local``), a ``/api/files/<key>`` disk reference, or an
    https URL (``s3``). Blocking — call via ``asyncio.to_thread`` from async
    code. Raises ValueError when the reference cannot be resolved.
    """
    if not looks_like_url(ref):
        raw = ref.split(",", 1)[1] if ref.startswith("data:") and "," in ref else ref
        return base64.b64decode(raw)
    if not ref.startswith(("http://", "https://")):
        if "/api/files/" in ref:
            key = ref.split("/api/files/", 1)[-1]
        else:
            key = ref[len(public_base()) + 1:]
        path = resolve_key(key)
        if path is None:
            raise ValueError("The stored file is missing from disk.")
        return path.read_bytes()
    import httpx

    res = httpx.get(ref, timeout=60.0, follow_redirects=True)
    res.raise_for_status()
    return res.content
