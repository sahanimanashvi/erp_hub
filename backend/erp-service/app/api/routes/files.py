"""Serving files that live on disk rather than inside a database row.

Only used when ``STORAGE_PROVIDER=disk``. With ``local`` there are no files to
serve (the bytes are still in the row); with ``s3`` the URL points at the bucket
and never reaches us.

Why this is authenticated rather than a public static mount: the things stored
here are student and staff attachments — identity documents, certificates,
photographs of children. A public URL is unguessable but permanent and
shareable, and "nobody will guess the UUID" is not a policy anyone should have to
defend about a minor's records. Requiring a signed-in caller costs one header and
removes the question.

That works in both clients: the portals are same-origin with the API and send
their session cookie on an ``<img>`` request, and the app attaches its bearer
token to image requests.
"""

from __future__ import annotations

import mimetypes

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse
from skolar_common.exceptions import NotFoundError
from skolar_common.rbac import Principal
from skolar_common.storage import provider, resolve_key

from app.api.deps import current_principal

router = APIRouter(prefix="/api/files", tags=["files"])


@router.get("/{key:path}")
async def get_file(
    key: str,
    _: Principal = Depends(current_principal),
) -> FileResponse:
    """Stream one stored file.

    A missing file and a key that tried to climb out of the storage root are the
    same 404 on purpose — distinguishing them tells a prober which of the two
    they achieved.
    """
    if provider() != "disk":
        raise NotFoundError("File storage is not in disk mode")

    path = resolve_key(key)
    if path is None:
        raise NotFoundError("File not found")

    media_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(
        path,
        media_type=media_type,
        headers={
            # The key contains a uuid and a stored file is never rewritten in
            # place, so the content at a given URL cannot change — it is safe to
            # cache hard. `private` because the response is per-viewer
            # authenticated and must not land in a shared proxy.
            "Cache-Control": "private, max-age=31536000, immutable",
        },
    )
