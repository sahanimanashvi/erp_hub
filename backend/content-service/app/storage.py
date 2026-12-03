"""Object storage for the bank's uploaded files (content.resources).

Why this is not ``skolar_common.storage``: every ERP service runs in the one
:8000 process, so ``STORAGE_PROVIDER`` is global. Turning it to ``s3`` would
change *every* upload in the ERP — staff photos, course materials — from an
embedded base64 string to an https URL, and on a box whose MinIO listens on
127.0.0.1 that URL is one no browser can open. The bank needs its own bucket
without taking that decision for the rest of the ERP, so it keeps a seam of its
own and the two can be reconciled later.

What is stored is the **key**, never a URL: the download route streams the bytes
back through the API, so the bucket never has to be reachable from a browser and
a file is only served to a caller the route has already checked.

Unset (no bucket), ``enabled()`` is False and the upload route answers 503. The
rest of the bank — the syllabus index, the structured notes — works regardless.
"""
from __future__ import annotations

import hashlib
import logging
import uuid
from functools import lru_cache

from app.settings import get_settings

log = logging.getLogger("content.storage")

_EXT = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "text/plain": ".txt",
    "text/markdown": ".md",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/zip": ".zip",
}

# What a reviewer may upload. Anything else is refused rather than stored under
# a mime the download route would hand back to a browser unchecked.
ALLOWED = frozenset(_EXT)

# Browsers do not agree on what to call some of these. Windows labels a ZIP
# "application/x-zip-compressed", older Firefox "application/x-zip", and a
# Markdown file arrives as "text/x-markdown", or with no type at all on most
# systems. The page offers .md and .zip, so refusing them by the label one
# browser happened to send turned a valid file away. Each alias maps to the one
# canonical type that is stored and served back.
_ALIASES = {
    "application/x-zip-compressed": "application/zip",
    "application/x-zip": "application/zip",
    "multipart/x-zip": "application/zip",
    "text/x-markdown": "text/markdown",
    "image/jpg": "image/jpeg",
    "image/pjpeg": "image/jpeg",
}
# A browser that does not know a type sends nothing or the generic one; only
# then is the file's extension asked. A specific type that is not allowed (say
# text/html named notes.md) is still refused.
_UNTYPED = frozenset({"", "application/octet-stream"})
_BY_EXT = {
    **{ext: mime for mime, ext in _EXT.items()},
    ".jpeg": "image/jpeg",
    ".markdown": "text/markdown",
}


def resolve_mime(sent: str | None, filename: str | None) -> str | None:
    """The canonical type to store for an upload, or None to refuse it."""
    mime = (sent or "").split(";")[0].strip().lower()
    mime = _ALIASES.get(mime, mime)
    if mime in ALLOWED:
        return mime
    name = filename or ""
    if mime in _UNTYPED and "." in name:
        return _BY_EXT.get("." + name.rsplit(".", 1)[-1].lower())
    return None


def enabled() -> bool:
    s = get_settings()
    return bool(s.content_s3_bucket and s.content_s3_access_key_id and s.content_s3_secret_access_key)


@lru_cache
def _client():
    import boto3  # imported lazily: the bank runs without a bucket

    s = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=s.content_s3_endpoint_url or None,
        aws_access_key_id=s.content_s3_access_key_id,
        aws_secret_access_key=s.content_s3_secret_access_key,
        region_name=s.content_s3_region or "us-east-1",
    )


def key_for(data: bytes, filename: str, mime: str) -> str:
    """A content-addressed key: the digest groups re-uploads of one file together."""
    digest = hashlib.sha256(data).hexdigest()
    ext = ""
    if "." in (filename or ""):
        ext = "." + filename.rsplit(".", 1)[-1].lower()
    ext = ext or _EXT.get(mime, "")
    prefix = (get_settings().content_s3_prefix or "content").strip("/")
    return f"{prefix}/{digest[:2]}/{digest[:16]}-{uuid.uuid4().hex[:8]}{ext}"


def put(data: bytes, *, filename: str, mime: str) -> str:
    """Upload and return the key to store. Blocking — call via asyncio.to_thread."""
    key = key_for(data, filename, mime)
    _client().put_object(
        Bucket=get_settings().content_s3_bucket,
        Key=key,
        Body=data,
        ContentType=mime or "application/octet-stream",
    )
    return key


def get(key: str) -> bytes:
    """The bytes behind a key. Blocking — call via asyncio.to_thread."""
    obj = _client().get_object(Bucket=get_settings().content_s3_bucket, Key=key)
    return obj["Body"].read()


def delete(key: str) -> None:
    """Blocking — call via asyncio.to_thread. A missing key is not an error."""
    try:
        _client().delete_object(Bucket=get_settings().content_s3_bucket, Key=key)
    except Exception:  # noqa: BLE001 — a retired row must not be held up by the bucket
        log.exception("could not delete %s", key)
