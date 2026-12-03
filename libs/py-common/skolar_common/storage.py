"""Object-storage seam for ERP file uploads (documents, attachments, materials).

Three backends behind one call, selected by ``STORAGE_PROVIDER`` env — exactly the
"flow now, credentials later" pattern (mirrors the payment-gateway seam):

* ``local`` (DEFAULT) — no external service. ``store_upload`` returns the base64
  payload (validated, whitespace removed), so files stay embedded in the DB
  exactly as today. Nothing to configure. This is the mode that made a page of
  100 staff 215 KB, of which 177 KB was other people's attachments: prefer
  ``disk`` or ``s3`` anywhere real.
* ``disk`` — the same idea as s3 with no account to open. Bytes are written under
  ``STORAGE_DIR`` and the reference becomes a URL served by the files route
  (``/api/files/<key>``), which requires a signed-in caller of the owning school.
* ``s3`` — an S3-compatible bucket (AWS S3 / Cloudflare R2 / Utho). The bytes go
  to the bucket, and the reference is the same ``/api/files/<key>`` form: the
  files route streams the object after the same school check. The bucket is
  never handed to a browser — not as a public URL, not as a presigned one —
  because a link that works for anyone who holds it is a link that works for
  another school.

Enabling disk (no credentials needed):
    STORAGE_PROVIDER=disk
    STORAGE_DIR=/var/lib/skolar/uploads      # default: ./var/uploads
    STORAGE_PUBLIC_BASE_URL=/api/files       # default; must match the files route

Enabling S3 (provide these later, then set ``STORAGE_PROVIDER=s3``):
    STORAGE_PROVIDER=s3
    S3_BUCKET=<bucket>                 # keep it PRIVATE: nothing is served from it directly
    S3_REGION=<region>                 # e.g. us-east-1 / auto (R2)
    S3_ENDPOINT_URL=<endpoint>         # e.g. https://<acct>.r2.cloudflarestorage.com
    S3_ACCESS_KEY_ID=<key>
    S3_SECRET_ACCESS_KEY=<secret>
    S3_PREFIX=erp                      # optional key prefix
    S3_PUBLIC_BASE_URL=<url>           # legacy: only used to recognise refs minted before
                                       # the files route served s3; no longer minted

**Keys are school-scoped.** A key is ``<prefix>/<school_id>/<kind>/<uuid><ext>``.
The files route serves it only to a caller whose token carries that school (or
the platform super admin). Keys minted before this — ``<prefix>/<kind>/<uuid>`` —
name no school, so nothing can say whose they are: they are served to the super
admin only, unless ``STORAGE_LEGACY_KEYS=allow`` is set to keep the old
"any signed-in caller" behaviour for a migration window.

**A reference is something this module issued.** ``read_stored`` reads inline
base64, a ``/api/files/<key>`` reference, or (legacy) a URL into OUR bucket — and
nothing else. It never makes an HTTP request: a stored reference used to be
fetched with ``httpx.get(ref, follow_redirects=True)``, and since a reference in
``local`` mode is whatever the client sent as "base64", a student could make the
server fetch any URL and hand back the response (its own ``/ready``, the cloud
metadata endpoint). Uploads are now strictly validated as base64 as well, so a
URL cannot be stored as a file in the first place.
"""

from __future__ import annotations

import base64
import binascii
import logging
import os
import re
import uuid
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urlparse

log = logging.getLogger("skolar.storage")

_EXT = {
    "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg",
    "image/webp": ".webp", "image/gif": ".gif", "text/plain": ".txt",
    "image/svg+xml": ".svg",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
}

#: The ceiling on one decoded upload, whatever the route's own (usually lower)
#: limit is. Overridable with ``STORAGE_MAX_UPLOAD_BYTES``.
DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# One path segment of a key: no "." or ".." (checked separately), no slashes,
# no backslashes, no drive letters, no percent-escapes.
_SEGMENT = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")
_SAFE_EXT = re.compile(r"^\.[a-z0-9]{1,10}$")
_SLUG = re.compile(r"[^a-z0-9_-]+")
_DATA_URL = re.compile(r"^data:[^,]*;base64,", re.IGNORECASE)


class InvalidUpload(ValueError):
    """An upload that is not a well-formed, non-empty, in-limit base64 file.

    A ValueError so a pydantic validator can raise it as-is; ``store_upload``
    turns it into the API's 422.
    """


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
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


def max_upload_bytes() -> int:
    try:
        return int(os.getenv("STORAGE_MAX_UPLOAD_BYTES") or DEFAULT_MAX_UPLOAD_BYTES)
    except ValueError:
        return DEFAULT_MAX_UPLOAD_BYTES


def legacy_keys_allowed() -> bool:
    """Whether a key minted before keys carried a school may go to any signed-in
    caller. Off unless ``STORAGE_LEGACY_KEYS=allow``: see the module docstring."""
    return (os.getenv("STORAGE_LEGACY_KEYS") or "").strip().lower() in {"allow", "signed_in", "1", "true"}


def _root_segments() -> list[str]:
    raw = os.getenv("S3_PREFIX", "erp")
    segs = [_SLUG.sub("-", s.lower()).strip("-") for s in raw.split("/") if s.strip()]
    return [s for s in segs if s] or ["erp"]


def _s3_configured() -> bool:
    return bool(os.getenv("S3_BUCKET"))


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
def canonical_school(school_id: object) -> str | None:
    """A school id as it appears in a key (lower-case UUID), or None if it is not one."""
    if school_id is None:
        return None
    try:
        return str(uuid.UUID(str(school_id)))
    except (ValueError, TypeError, AttributeError):
        return None


def decode_upload(raw_b64: str, *, max_bytes: int | None = None) -> tuple[str, bytes]:
    """Strictly validate an uploaded file; return ``(base64, bytes)``.

    Accepts plain base64 or a ``data:<type>;base64,`` URL (the form a browser's
    FileReader produces) and ignores whitespace (line-wrapped base64 from a
    mobile client). Anything else — a URL, a path, a stray character, padding in
    the wrong place — is refused rather than stored: in ``local`` mode the stored
    reference IS this string, and every reader of a reference used to treat a
    URL-shaped one as something to fetch.
    """
    if not isinstance(raw_b64, str):
        raise InvalidUpload("The file did not arrive whole. Try again.")
    text = _DATA_URL.sub("", raw_b64.strip(), count=1)
    text = "".join(text.split())
    if not text:
        raise InvalidUpload("The file is empty.")
    limit = max_bytes if max_bytes is not None else max_upload_bytes()
    # Refuse an oversized payload before decoding it, not after.
    if len(text) > (limit // 3 + 1) * 4:
        raise InvalidUpload(f"The file is larger than {_mb(limit)}.")
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InvalidUpload("The file did not arrive whole. Try again.") from exc
    if not data:
        raise InvalidUpload("The file is empty.")
    if len(data) > limit:
        raise InvalidUpload(f"The file is larger than {_mb(limit)}.")
    # "/" and letters are base64, so "/api/files/<key>" survives the check above.
    # In local mode it would then be stored verbatim and read back as a
    # reference to somebody else's file.
    if looks_like_url(text):
        raise InvalidUpload("The file did not arrive whole. Try again.")
    return text, data


def _mb(n: int) -> str:
    return f"{n // (1024 * 1024)} MB" if n >= 1024 * 1024 else f"{n} bytes"


# ---------------------------------------------------------------------------
# Keys
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class StoredKey:
    key: str
    school_id: str | None   # None: a legacy key that names no school


def parse_key(key: str) -> StoredKey | None:
    """The key, if it is one this module could have minted; else None.

    Canonical form only: no ``..``, no ``.``, no empty segment, no backslash, no
    leading slash. Checking the school in a key that still had ``..`` in it would
    check the wrong school — ``erp/<mine>/../<theirs>/x.pdf`` names mine and
    opens theirs.
    """
    if not key or not isinstance(key, str):
        return None
    segs = key.split("/")
    if len(segs) < 2:
        return None
    for s in segs:
        if s in (".", "..") or not _SEGMENT.match(s):
            return None
    root = _root_segments()
    school = None
    if segs[: len(root)] == root and len(segs) > len(root) + 1:
        candidate = segs[len(root)]
        if _UUID.match(candidate):
            school = candidate
    return StoredKey(key=key, school_id=school)


def key_school(key: str) -> str | None:
    parsed = parse_key(key)
    return parsed.school_id if parsed else None


def may_read_key(key: str, *, school_id: str | None, is_superadmin: bool) -> bool:
    """Whether a caller with this token may be given the file under ``key``.

    The rule the files route applies: the super admin may read anything; anyone
    else only a key minted for the school their token is for. A legacy key
    (no school in it) only under ``STORAGE_LEGACY_KEYS=allow``.
    """
    parsed = parse_key(key)
    if parsed is None:
        return False
    if is_superadmin:
        return True
    mine = canonical_school(school_id)
    if mine is None:
        return False
    if parsed.school_id is None:
        return legacy_keys_allowed()
    return parsed.school_id == mine


def resolve_key(key: str) -> Path | None:
    """The on-disk path for a stored key, or None if the key escapes the root.

    The guard is the point. ``key`` arrives from a URL, so without resolving and
    re-checking containment, ``../../etc/passwd`` is a file-read primitive.
    """
    if parse_key(key) is None:
        return None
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


def _key(filename: str, content_type: str, prefix: str, *, school_id: str | None = None) -> str:
    ext = ""
    if "." in (filename or ""):
        ext = "." + filename.rsplit(".", 1)[-1].lower()
    # Only a plain extension: a filename is the client's, and "x.png/../../y"
    # must not become path segments.
    if not _SAFE_EXT.match(ext):
        ext = _EXT.get((content_type or "").split(";")[0].strip().lower(), "")
    kind = [s for s in (_SLUG.sub("-", p.lower()).strip("-") for p in (prefix or "").split("/")) if s]
    school = canonical_school(school_id)
    parts = [*_root_segments(), *([school] if school else []), *(kind or ["uploads"])]
    return "/".join([*parts, f"{uuid.uuid4().hex}{ext}"])


# ---------------------------------------------------------------------------
# S3
# ---------------------------------------------------------------------------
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


def _s3_get(key: str) -> bytes:
    obj = _client().get_object(Bucket=os.environ["S3_BUCKET"], Key=key)
    limit = max_upload_bytes()
    if int(obj.get("ContentLength") or 0) > limit:
        raise ValueError("The stored file is larger than any upload could be.")
    data = obj["Body"].read(limit + 1)
    if len(data) > limit:
        raise ValueError("The stored file is larger than any upload could be.")
    return data


def _legacy_s3_key(ref: str) -> str | None:
    """The bucket key inside a URL this module minted before refs were routed.

    Recognised, never fetched: the bytes are read with the bucket credentials, so
    only a key in OUR bucket can come back, whatever host the URL names.
    """
    public = (os.getenv("S3_PUBLIC_BASE_URL") or "").rstrip("/")
    if public and ref.startswith(public + "/"):
        rest = ref[len(public) + 1:].split("?", 1)[0].split("#", 1)[0]
        return unquote(rest)
    bucket = os.getenv("S3_BUCKET")
    if not bucket:
        return None
    parts = urlparse(ref)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    endpoint = os.getenv("S3_ENDPOINT_URL")
    if endpoint:
        if parts.hostname != (urlparse(endpoint).hostname or ""):
            return None
    elif not re.fullmatch(r"s3([.-][a-z0-9-]+)*\.amazonaws\.com", parts.hostname):
        return None
    # Presigned with path-style addressing: /<bucket>/<key>?X-Amz-...
    path = unquote(parts.path)
    if not path.startswith(f"/{bucket}/"):
        return None
    return path[len(bucket) + 2:]


# ---------------------------------------------------------------------------
# Store / read
# ---------------------------------------------------------------------------
def store_upload(
    *,
    raw_b64: str,
    filename: str,
    content_type: str,
    key_prefix: str = "uploads",
    school_id: str | None = None,
    max_bytes: int | None = None,
) -> str:
    """Validate an uploaded file, persist it, and return a stored reference.

    ``local`` (default): returns the (validated) base64 — embedded as today.
    ``disk`` / ``s3``: writes the bytes under ``<prefix>/<school_id>/<kind>/`` and
    returns ``/api/files/<key>``.

    ``school_id`` is the school the file belongs to; every request-path caller
    passes its active school. Without one the key names no school and is served
    under the legacy rule (super admin only, by default) — fine for a script, not
    for a route.

    Raises the API's 422 when the payload is not a strictly valid, non-empty
    base64 file within ``max_bytes`` (default ``STORAGE_MAX_UPLOAD_BYTES``).

    Blocking (boto3) on the S3 path — call via ``asyncio.to_thread`` from async
    handlers. On the ``local`` path it does no IO and is safe to call inline.
    """
    try:
        b64, data = decode_upload(raw_b64, max_bytes=max_bytes)
    except InvalidUpload as exc:
        from skolar_common.exceptions import ValidationError

        raise ValidationError(str(exc)) from exc

    if not enabled():
        return b64
    if school_id is not None and canonical_school(school_id) is None:
        raise ValueError(f"not a school id: {school_id!r}")
    if school_id is None:
        log.warning("store_upload without a school: key %r names no school", key_prefix)

    key = _key(filename, content_type, key_prefix, school_id=school_id)
    if provider() == "disk":
        try:
            path = disk_root() / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            return f"{public_base()}/{key}"
        except Exception:  # noqa: BLE001 — never lose an upload to a disk hiccup
            log.exception("disk write failed; falling back to embedded storage")
            return b64

    try:
        _client().put_object(
            Bucket=os.environ["S3_BUCKET"], Key=key, Body=data,
            ContentType=content_type or "application/octet-stream",
        )
        return f"{public_base()}/{key}"
    except Exception:  # noqa: BLE001 — never lose an upload to a storage hiccup
        log.exception("S3 upload failed; falling back to embedded storage")
        return b64


def key_from_ref(ref: str) -> str | None:
    """The key inside a ``/api/files/<key>`` (or custom public base) reference."""
    if not ref:
        return None
    for base in {"/api/files", public_base()}:
        if ref.startswith(base + "/"):
            rest = ref[len(base) + 1:]
            return None if ("?" in rest or "#" in rest) else rest
    return None


def read_key(key: str) -> bytes:
    """The bytes under a key: the disk copy if there is one, else the bucket's."""
    if parse_key(key) is None:
        raise ValueError("That is not a stored-file key.")
    path = resolve_key(key)
    if path is not None:
        return path.read_bytes()
    if _s3_configured() and provider() == "s3":
        return _s3_get(key)
    raise ValueError("The stored file is missing.")


def read_stored(ref: str, *, school_id: str | None = None) -> bytes:
    """The bytes behind a reference ``store_upload`` returned, whatever the backend.

    Inline base64 (``local``), a ``/api/files/<key>`` reference (``disk``/``s3``),
    or — for rows written before refs were routed — an https URL into our own
    bucket, read with the bucket credentials. Never an HTTP request.

    ``school_id``, when given, must own a school-scoped key: a row in one school
    pointing at another school's file is refused rather than followed.

    Blocking — call via ``asyncio.to_thread`` from async code. Raises ValueError
    when the reference cannot be resolved.
    """
    if not ref:
        raise ValueError("No stored reference.")
    if not looks_like_url(ref):
        raw = ref.split(",", 1)[1] if ref.startswith("data:") and "," in ref else ref
        return base64.b64decode(raw)

    key = key_from_ref(ref)
    if key is not None:
        parsed = parse_key(key)
        if parsed is None:
            raise ValueError("That is not a stored-file reference.")
        mine = canonical_school(school_id)
        if mine is not None and parsed.school_id is not None and parsed.school_id != mine:
            raise ValueError("That file belongs to another school.")
        return read_key(key)

    legacy = _legacy_s3_key(ref)
    if legacy is not None and _s3_configured():
        return _s3_get(legacy)
    # Not one of ours. The old code fetched it, which made every stored
    # reference a server-side request to wherever the client said.
    raise ValueError("That is not a reference this storage issued.")


# ---------------------------------------------------------------------------
# Serving
# ---------------------------------------------------------------------------
#: Types a browser may render inline on the app's own origin: none of them can
#: run script there. Everything else goes out as an attachment.
INLINE_TYPES = frozenset({
    "image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "text/plain",
})
#: For a document that is opened directly rather than embedded: no script, an
#: opaque origin, nothing fetched. SVG may still paint with its own styles.
SANDBOX_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"


def serving_headers(media_type: str | None) -> dict[str, str]:
    """Headers for a stored file served from the app's own origin.

    ``nosniff`` everywhere, so a file is only ever the type we say. An SVG is an
    image to an ``<img>`` but a scriptable document when opened on its own, so it
    is sandboxed; anything not known to be inert is also an attachment.
    """
    kind = (media_type or "").split(";")[0].strip().lower()
    headers = {"X-Content-Type-Options": "nosniff"}
    if kind in INLINE_TYPES:
        headers["Content-Disposition"] = "inline"
    elif kind == "image/svg+xml":
        headers["Content-Disposition"] = "inline"
        headers["Content-Security-Policy"] = SANDBOX_CSP
    else:
        headers["Content-Disposition"] = "attachment"
        headers["Content-Security-Policy"] = SANDBOX_CSP
    return headers


__all__ = [
    "DEFAULT_MAX_UPLOAD_BYTES", "INLINE_TYPES", "InvalidUpload", "SANDBOX_CSP", "StoredKey",
    "canonical_school", "decode_upload", "disk_root", "enabled", "key_from_ref",
    "key_school", "legacy_keys_allowed", "looks_like_url", "max_upload_bytes",
    "may_read_key", "parse_key", "provider", "public_base", "read_key", "read_stored",
    "resolve_key", "serving_headers", "store_upload",
]
