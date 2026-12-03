"""Thin client for trusted calls into auth-service (service-to-service).

Used to resolve a user by email when adding a member by email. Authenticated
with the shared internal-service token (never a user token).
"""

from __future__ import annotations

import httpx
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError

from app.settings import TenancySettings


def _raise_for(resp: httpx.Response, *, missing: str) -> None:
    """Turn auth-service's refusals into the same errors here, with its message.

    A refusal from app/login_owner.py (403) must reach the person as a reason
    ("this login is also used at another school"), not as a 500.
    """
    if resp.status_code < 400:
        return
    try:
        message = (resp.json().get("error") or {}).get("message")
    except ValueError:
        message = None
    if resp.status_code == 404:
        raise NotFoundError(missing)
    if resp.status_code == 403:
        raise ForbiddenError(message or "This login can't be changed from here.")
    if resp.status_code == 409:
        raise ConflictError(message or "The login changed; reload and try again.")
    resp.raise_for_status()


class AuthClient:
    def __init__(self, settings: TenancySettings) -> None:
        self.base = settings.auth_service_url.rstrip("/")
        self.token = settings.internal_service_token

    async def get_user_id_by_email(self, email: str) -> str:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{self.base}/internal/users/by-email",
                params={"email": email},
                headers={"X-Internal-Token": self.token},
            )
        if resp.status_code == 404:
            raise NotFoundError(f"No user found with email {email}")
        resp.raise_for_status()
        return resp.json()["id"]

    async def users_by_ids(self, user_ids: list[str]) -> dict[str, dict]:
        """Resolve a batch of user ids to {id: {email, full_name}}.

        Best-effort: if auth-service is unreachable the caller still has the
        memberships, so this returns {} rather than failing the whole page.
        """
        ids = [str(i) for i in user_ids if i]
        if not ids:
            return {}
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    f"{self.base}/internal/users/by-ids",
                    json={"user_ids": ids},
                    headers={"X-Internal-Token": self.token},
                )
            resp.raise_for_status()
            return resp.json().get("users") or {}
        except (httpx.HTTPError, ValueError):
            return {}

    async def create_user(
        self, *, email: str, password: str, full_name: str | None,
        school_id: str | None = None,
    ) -> dict:
        """Provision a login (idempotent). Returns {"id", "existed"}.

        ``existed`` is True when a login already existed for this email — the
        password is NOT changed in that case, so callers can detect duplicates.
        ``school_id`` is the school issuing a NEW login: only it may later reset
        or remove that login. Omit it only for a platform-issued login.
        """
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{self.base}/internal/users",
                json={"email": email, "password": password, "full_name": full_name,
                      "school_id": str(school_id) if school_id else None},
                headers={"X-Internal-Token": self.token},
            )
        _raise_for(resp, missing=f"No user found with email {email}")
        data = resp.json()
        return {"id": data["id"], "existed": bool(data.get("existed"))}

    async def set_password(
        self, *, email: str, password: str,
        email_credentials: bool = False, school_name: str | None = None,
        role: str | None = None,
        school_id: str | None = None, platform: bool = False,
        user_id: str | None = None, school_slug: str | None = None,
    ) -> bool:
        """Reset an existing login's password, optionally emailing the new password.

        Say on whose behalf: ``school_id`` for a school's own staff, or
        ``platform=True`` from a super-admin route. auth-service refuses (403)
        a login the school did not issue, one shared with another school, and
        any platform admin's — see auth-service app/login_owner.py.

        Returns whether the credential email was actually delivered.
        """
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                f"{self.base}/internal/users/set-password",
                json={
                    "email": email, "user_id": user_id, "password": password,
                    "email_credentials": email_credentials, "school_name": school_name,
                    # The email links to this school's own sign-in page.
                    "school_slug": school_slug, "role": role,
                    "school_id": str(school_id) if school_id else None,
                    "platform": platform,
                },
                headers={"X-Internal-Token": self.token},
            )
        _raise_for(resp, missing=f"No user found with email {email}")
        return bool(resp.json().get("emailed"))
