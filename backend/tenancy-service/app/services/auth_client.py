"""Thin client for trusted calls into auth-service (service-to-service).

Used to resolve a user by email when adding a member by email. Authenticated
with the shared internal-service token (never a user token).
"""

from __future__ import annotations

import httpx
from skolar_common.exceptions import NotFoundError

from app.settings import TenancySettings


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

    async def create_user(self, *, email: str, password: str, full_name: str | None) -> dict:
        """Provision a login (idempotent). Returns {"id", "existed"}.

        ``existed`` is True when a login already existed for this email — the
        password is NOT changed in that case, so callers can detect duplicates.
        """
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{self.base}/internal/users",
                json={"email": email, "password": password, "full_name": full_name},
                headers={"X-Internal-Token": self.token},
            )
        resp.raise_for_status()
        data = resp.json()
        return {"id": data["id"], "existed": bool(data.get("existed"))}

    async def set_password(
        self, *, email: str, password: str,
        email_credentials: bool = False, school_name: str | None = None,
        role: str | None = None,
    ) -> bool:
        """Reset an existing login's password, optionally emailing the new password.

        Returns whether the credential email was actually delivered. 404s if no
        such user exists.
        """
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                f"{self.base}/internal/users/set-password",
                json={
                    "email": email, "password": password,
                    "email_credentials": email_credentials, "school_name": school_name,
                    "role": role,
                },
                headers={"X-Internal-Token": self.token},
            )
        if resp.status_code == 404:
            raise NotFoundError(f"No user found with email {email}")
        resp.raise_for_status()
        return bool(resp.json().get("emailed"))
