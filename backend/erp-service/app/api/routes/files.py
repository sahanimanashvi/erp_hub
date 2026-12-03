"""Serving files that live outside a database row.

Used when ``STORAGE_PROVIDER`` is ``disk`` or ``s3``. With ``local`` there are no
files to serve (the bytes are still in the row). With ``s3`` the bytes come from
the bucket, but the bucket is never shown to a browser: the reference is this
route, so the same check applies whichever backend holds the bytes.

Why this is authenticated rather than a public static mount: the things stored
here are student and staff attachments — identity documents, certificates,
photographs of children. A public URL is unguessable but permanent and
shareable, and "nobody will guess the UUID" is not a policy anyone should have to
defend about a minor's records.

And why "signed in" is not enough: a key is ``erp/<school_id>/<kind>/<uuid>``, and
a file is served only to a caller whose token is for that school, or to the
platform super admin. Before keys carried the school, any signed-in user of any
school could open any school's file whose address they had. A key minted before
that (``erp/<kind>/<uuid>``) cannot say whose it is, so it is the super admin's
only, unless ``STORAGE_LEGACY_KEYS=allow`` is set for a migration window (see
``skolar_common.storage``).

That works in both clients: the portals are same-origin with the API and send
their session cookie on an ``<img>`` request, and the app attaches its bearer
token to image requests.
"""

from __future__ import annotations

import asyncio
import mimetypes

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse, Response
from skolar_common import storage
from skolar_common.exceptions import NotFoundError
from skolar_common.rbac import Principal

from app.api.deps import current_principal

router = APIRouter(prefix="/api/files", tags=["files"])

# The key contains a uuid and a stored file is never rewritten in place, so the
# content at a given URL cannot change — it is safe to cache hard. `private`
# because the response is per-viewer authenticated and must not land in a
# shared proxy.
_CACHE = "private, max-age=31536000, immutable"


@router.get("/{key:path}")
async def get_file(
    key: str,
    principal: Principal = Depends(current_principal),
) -> Response:
    """Stream one stored file, to a member of the school that owns it.

    A missing file, a key that tried to climb out of the storage root and a key
    that belongs to another school are the same 404 on purpose — distinguishing
    them tells a prober which of the three they achieved.
    """
    if not storage.enabled():
        raise NotFoundError("File not found")
    if not storage.may_read_key(
        key, school_id=principal.school_id, is_superadmin=principal.is_superadmin
    ):
        raise NotFoundError("File not found")

    name = key.rsplit("/", 1)[-1]
    media_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
    headers = {"Cache-Control": _CACHE, **storage.serving_headers(media_type)}

    path = storage.resolve_key(key)
    if path is not None:
        return FileResponse(path, media_type=media_type, headers=headers)
    if storage.provider() == "s3":
        try:
            data = await asyncio.to_thread(storage.read_key, key)
        except Exception as exc:  # noqa: BLE001 — a missing object is a 404, not a 500
            raise NotFoundError("File not found") from exc
        return Response(content=data, media_type=media_type, headers=headers)
    raise NotFoundError("File not found")
