"""Pulling uploaded files out of the ``profile`` blob on the way IN.

The portals post a whole profile object, and any file the user attached arrives
inside it as a ``data:<mime>;base64,...`` string — a document in
``profile.documents[].url``, a photograph in ``profile.photoUrl``. Stored as-is,
that file becomes part of a database row and is then re-sent on every read of
that row forever.

So the base64 is intercepted here, handed to ``skolar_common.storage``, and
replaced by the reference storage gives back. With ``STORAGE_PROVIDER=local``
(the default) storage hands the base64 straight back and nothing changes, so this
is inert until a provider is configured — the same "flow now, credentials later"
seam the payment gateway uses.

Deliberately shape-driven rather than a list of known keys: it rewrites any
string anywhere in the profile that turns out to be an inlined file. A new
feature that adds ``signatureImage`` gets the same treatment without anyone
remembering to come back here.
"""

from __future__ import annotations

import asyncio
import logging
import re

from skolar_common.storage import enabled, store_upload

log = logging.getLogger("skolar.profile_files")

_DATA_URI = re.compile(r"^data:([^;,]*);base64,(.*)$", re.IGNORECASE | re.DOTALL)

#: Below this, an inlined file is an icon and not worth a round trip to storage.
_FLOOR = 512

#: Depth limit — a profile is a form, not a tree, and an unbounded walk over
#: client-supplied JSON is how you get a stack overflow from a POST body.
_MAX_DEPTH = 6


def _filename_for(hint: object, content_type: str) -> str:
    if isinstance(hint, str) and "." in hint:
        return hint
    return f"upload{_ext(content_type)}"


def _ext(content_type: str) -> str:
    return {
        "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
        "application/pdf": ".pdf",
    }.get(content_type.lower(), "")


def _externalize_str(value: str, *, name_hint: object, key_prefix: str) -> str:
    m = _DATA_URI.match(value)
    if m is None or len(value) <= _FLOOR:
        return value
    content_type, payload = m.group(1) or "application/octet-stream", m.group(2)
    try:
        return store_upload(
            raw_b64=payload,
            filename=_filename_for(name_hint, content_type),
            content_type=content_type,
            key_prefix=key_prefix,
        )
    except Exception:  # noqa: BLE001 — an upload must never be lost to this
        log.exception("could not externalize an inlined file; leaving it embedded")
        return value


def _walk(node, *, key_prefix: str, depth: int = 0, name_hint: object = None):
    if depth > _MAX_DEPTH:
        return node
    if isinstance(node, str):
        return _externalize_str(node, name_hint=name_hint, key_prefix=key_prefix)
    if isinstance(node, list):
        return [_walk(v, key_prefix=key_prefix, depth=depth + 1) for v in node]
    if isinstance(node, dict):
        # A sibling "name" is the uploader's own filename — worth keeping, since
        # it is what a download should be called.
        hint = node.get("name") or node.get("filename")
        return {
            k: _walk(v, key_prefix=key_prefix, depth=depth + 1, name_hint=hint)
            for k, v in node.items()
        }
    return node


def externalize(profile: dict | None, *, key_prefix: str = "profiles") -> dict | None:
    """Return the profile with any inlined file replaced by a stored reference.

    A no-op — same object, no copying, no IO — when no storage provider is
    configured, so the default deployment behaves exactly as it does today.
    """
    if not profile or not enabled():
        return profile
    return _walk(profile, key_prefix=key_prefix)


async def externalize_async(profile: dict | None, *, key_prefix: str = "profiles") -> dict | None:
    """``externalize`` off the event loop.

    The S3 path is blocking boto3 and the disk path is blocking file IO, and
    either would stall every other request on the worker if awaited inline.
    """
    if not profile or not enabled():
        return profile
    return await asyncio.to_thread(externalize, profile, key_prefix=key_prefix)


__all__ = ["externalize", "externalize_async"]
