"""Booking Zoom meetings for scheduled online classes.

Server-to-Server OAuth, not the user-authorised kind: a school has one Zoom
account and the ERP acts on its behalf, so there is no consent screen and no
refresh token to keep alive. Three credentials in the environment, an access
token good for an hour, done.

    ZOOM_ACCOUNT_ID
    ZOOM_CLIENT_ID
    ZOOM_CLIENT_SECRET
    ZOOM_HOST_EMAIL   (optional — defaults to "me", the token's own account)

With none of them set the client reports itself unconfigured and callers skip
booking, which is what lets the module keep working before Zoom is connected.

What is deliberately NOT here:
  * `start_url` is read from Zoom's response and thrown away. It embeds a
    short-lived token granting host control; storing or forwarding it turns a
    schedule into a credential.
  * No retries. A failed booking is recorded on the class and the class still
    saves — a Zoom outage must not stop a school from writing its timetable.
"""

from __future__ import annotations

import base64
import logging
from datetime import date as date_cls
from datetime import datetime, time as time_cls, timedelta, timezone

import httpx

log = logging.getLogger("skolar.zoom")

_TOKEN_URL = "https://zoom.us/oauth/token"
_API = "https://api.zoom.us/v2"

# Refreshed a minute early so a token cannot expire mid-flight.
_TOKEN_SKEW = timedelta(seconds=60)


class ZoomError(RuntimeError):
    """Zoom refused the call. Carries the message worth showing an operator."""


class ZoomClient:
    """One per process; holds the cached token.

    The token is cached on the instance rather than fetched per call: it lasts an
    hour, and Zoom rate-limits token requests hard enough that a token per
    meeting would fail under a bulk timetable import.
    """

    def __init__(
        self,
        *,
        account_id: str | None,
        client_id: str | None,
        client_secret: str | None,
        host_email: str | None = None,
        timezone_name: str = "Asia/Kolkata",
    ) -> None:
        self.account_id = account_id or ""
        self.client_id = client_id or ""
        self.client_secret = client_secret or ""
        # "me" is the account the token belongs to — correct when a school books
        # everything from one Zoom user, which is the common setup.
        self.host = host_email or "me"
        self.timezone_name = timezone_name
        self._token: str | None = None
        self._expires_at: datetime = datetime.min.replace(tzinfo=timezone.utc)

    @property
    def configured(self) -> bool:
        return bool(self.account_id and self.client_id and self.client_secret)

    async def _access_token(self) -> str:
        now = datetime.now(tz=timezone.utc)
        if self._token and now < self._expires_at - _TOKEN_SKEW:
            return self._token

        basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode()
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                _TOKEN_URL,
                params={"grant_type": "account_credentials", "account_id": self.account_id},
                headers={"Authorization": f"Basic {basic}"},
            )
        if resp.status_code != 200:
            raise ZoomError(f"Zoom rejected the credentials ({resp.status_code}): {resp.text[:200]}")
        payload = resp.json()
        self._token = payload["access_token"]
        self._expires_at = now + timedelta(seconds=int(payload.get("expires_in", 3600)))
        return self._token

    async def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        token = await self._access_token()
        async with httpx.AsyncClient(timeout=20.0) as client:
            return await client.request(
                method, f"{_API}{path}",
                headers={"Authorization": f"Bearer {token}"},
                **kwargs,
            )

    def _start_time(self, on: date_cls, at: time_cls) -> str:
        """Zoom's `start_time` alongside an explicit `timezone`.

        Sent WITHOUT a zone suffix and paired with `timezone` in the body, which
        is how Zoom reads a local wall-clock time. Appending a Z would book the
        class at the school's hour interpreted as UTC — hours off, and silently.
        """
        return datetime.combine(on, at).strftime("%Y-%m-%dT%H:%M:%S")

    @staticmethod
    def _duration(start: time_cls, end: time_cls) -> int:
        mins = (end.hour * 60 + end.minute) - (start.hour * 60 + start.minute)
        # Zoom rejects a non-positive duration; a same-day class shorter than a
        # minute is a data problem, not something to pass on.
        return max(1, mins)

    async def create_meeting(
        self, *, topic: str, on: date_cls, start: time_cls, end: time_cls,
        agenda: str = "",
    ) -> dict:
        """Book a scheduled meeting. Returns {"id", "join_url"}."""
        body = {
            "topic": topic[:200],
            "type": 2,  # scheduled, fixed time
            "start_time": self._start_time(on, start),
            "duration": self._duration(start, end),
            "timezone": self.timezone_name,
            "agenda": agenda[:2000],
            "settings": {
                "join_before_host": True,      # a class must not wait on the teacher
                "waiting_room": False,          # ...which a waiting room would undo
                "mute_upon_entry": True,
                "participant_video": False,
                "approval_type": 2,             # no registration
            },
        }
        resp = await self._request("POST", f"/users/{self.host}/meetings", json=body)
        if resp.status_code not in (200, 201):
            raise ZoomError(f"Couldn't create the Zoom meeting ({resp.status_code}): {resp.text[:300]}")
        data = resp.json()
        # start_url is present in the response and intentionally not returned.
        return {"id": str(data["id"]), "join_url": data["join_url"]}

    async def update_meeting(
        self, meeting_id: str, *, topic: str, on: date_cls, start: time_cls, end: time_cls,
    ) -> None:
        body = {
            "topic": topic[:200],
            "start_time": self._start_time(on, start),
            "duration": self._duration(start, end),
            "timezone": self.timezone_name,
        }
        resp = await self._request("PATCH", f"/meetings/{meeting_id}", json=body)
        # 404 means it is already gone from Zoom's side; nothing to reconcile.
        if resp.status_code not in (204, 404):
            raise ZoomError(f"Couldn't update the Zoom meeting ({resp.status_code}): {resp.text[:300]}")

    async def delete_meeting(self, meeting_id: str) -> None:
        resp = await self._request("DELETE", f"/meetings/{meeting_id}")
        if resp.status_code not in (204, 404):
            raise ZoomError(f"Couldn't delete the Zoom meeting ({resp.status_code}): {resp.text[:300]}")
