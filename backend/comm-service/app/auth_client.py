"""Trusted calls into auth-service, for adding a blog writer.

Authenticated with the shared internal-service token, never a user token. The
same calls tenancy-service makes to provision a school's owner login.
"""

from __future__ import annotations

import httpx

from app.settings import CommSettings


class AuthClient:
    def __init__(self, settings: CommSettings) -> None:
        self.base = settings.auth_service_url.rstrip("/")
        self.token = settings.internal_service_token

    async def find_user(self, email: str) -> dict | None:
        """The login for this email ({"id", "email", "full_name"}), or None if there is none."""
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{self.base}/internal/users/by-email",
                params={"email": email},
                headers={"X-Internal-Token": self.token},
            )
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        return resp.json()

    async def create_user(self, *, email: str, password: str, full_name: str | None) -> dict:
        """Provision a login, or find the one that exists. Returns {"id", "email", "existed"}.

        An existing login keeps its password: the writer signs in with the
        password they already have.
        """
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{self.base}/internal/users",
                json={"email": email, "password": password, "full_name": full_name},
                headers={"X-Internal-Token": self.token},
            )
        resp.raise_for_status()
        data = resp.json()
        return {"id": data["id"], "email": data.get("email") or email, "existed": bool(data.get("existed"))}
