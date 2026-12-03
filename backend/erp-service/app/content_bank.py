"""The content bank, as the ERP uses it: matching a school's subjects to it.

The bank (content-service, ``/api/content``) is a database of its own and a
package of its own — every backend service is a package literally named ``app``,
imported in isolation, so the ERP can neither query nor import it. Both run in
the one :8000 process, so this talks HTTP to localhost with the shared internal
token, the way ``api/routes/parent_logins.py`` talks to auth-service.

Two calls, and they fail differently on purpose:

* ``match_subjects`` returns None when the bank is unreachable. Suggestions are
  a convenience; the mapping screen still lets a principal pick by hand.
* ``offerings_status`` raises. It is what a write is validated against, and a
  mapping that was never checked must not be stored.
"""

from __future__ import annotations

import logging
from collections.abc import Collection, Sequence

import httpx
from fastapi import status
from skolar_common.exceptions import AppError

from app.settings import get_settings

log = logging.getLogger("erp.content_bank")

_TIMEOUT = 8.0


class BankUnavailable(AppError):
    """The bank could not be reached, so nothing could be checked against it."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "content_bank_unavailable"


async def _post(path: str, body: dict) -> dict:
    settings = get_settings()
    base = (settings.content_service_url or "http://localhost:8000").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            resp = await client.post(
                f"{base}/api/content{path}", json=body,
                headers={"X-Internal-Token": settings.internal_service_token})
    except httpx.HTTPError as exc:
        raise BankUnavailable("The syllabus bank could not be reached") from exc
    if resp.status_code >= 400:
        # 503 is the bank saying it has no database configured, which is a
        # normal state on a server that never set CONTENT_DATABASE_URL.
        log.warning("content bank %s: HTTP %s", path, resp.status_code)
        raise BankUnavailable("The syllabus bank is not available")
    return resp.json()


async def match_subjects(*, board: str, items: Sequence[dict], lang: str = "en") -> dict | None:
    """Which bank offering each (class level, subject name) is, or None if the bank is down.

    ``items`` carry a ``key`` the caller lines its rows up by. It must not be a
    subject id: the bank keeps no school data and should not be handed any.
    """
    if not board or not items:
        return None
    try:
        return await _post("/match-subjects",
                           {"board": board, "lang": lang, "items": list(items)})
    except BankUnavailable:
        return None


async def offerings_status(codes: Collection[str]) -> dict[str, str]:
    """Each offering code as "ok", "empty" or "unknown". Raises when the bank is down."""
    wanted = list(dict.fromkeys(c for c in codes if c))
    if not wanted:
        return {}
    return (await _post("/offerings/status", {"codes": wanted})).get("offerings", {})
