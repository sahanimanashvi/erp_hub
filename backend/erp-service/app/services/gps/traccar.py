"""Traccar — the GPS server the school buses report to.

Traccar (https://www.traccar.org) receives positions from the tracker fitted in
a bus, or from the Traccar Client app on the driver's phone, over whichever of
its 200+ device protocols the hardware speaks. This module is the ERP's side of
that: it reads the newest position of each device over Traccar's REST API, and
registers a device the first time a route names it, so the principal never has
to open Traccar's own screens.

Pull, not push. The tracking screens already poll every 30 s; reading Traccar
at that moment keeps every write inside the reader's own tenant session (no
cross-school lookup from an unauthenticated webhook) and needs no inbound port
on the ERP. Readers within CACHE_SECONDS of each other share one fetch.

One Traccar serves every school on a server, so each device the ERP registers
carries its school's id (attribute SCHOOL_ATTR), and a position is only handed
to that school. Without it, one school's principal could type another school's
tracker IMEI and watch that school's bus. A device created by hand in Traccar
has no school until the ERP sees it, and is then claimed by the first school
whose route names it.

Unset TRACCAR_URL keeps the module exactly as before: positions come only from
POST /routes/{id}/ping (the office's manual box).

No SDK: JSON over httpx, as services/livekit.py does. Chosen by GPS_PROVIDER
(see app/services/gps/__init__.py).
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime

import httpx

from app.services.gps.base import KNOTS_TO_KMPH, Position
from app.settings import get_settings

log = logging.getLogger(__name__)

CACHE_SECONDS = 10
SCHOOL_ATTR = "skolarSchoolId"


def missing() -> str | None:
    """Why Traccar is not live, in words for the setup screens; None when it is."""
    s = get_settings()
    if not s.traccar_url:
        return "TRACCAR_URL is not set on the server."
    if not (s.traccar_token or (s.traccar_user and s.traccar_password)):
        return "Traccar's API token (or user and password) is not set on the server."
    return None


def configured() -> bool:
    s = get_settings()
    return bool(s.traccar_url and (s.traccar_token or (s.traccar_user and s.traccar_password)))


def _client() -> httpx.AsyncClient:
    s = get_settings()
    headers = {"Accept": "application/json"}
    auth = None
    if s.traccar_token:
        headers["Authorization"] = f"Bearer {s.traccar_token}"
    else:
        auth = (s.traccar_user or "", s.traccar_password or "")
    return httpx.AsyncClient(base_url=(s.traccar_url or "").rstrip("/"), headers=headers, auth=auth, timeout=8)


def _parse_time(v: str | None) -> datetime | None:
    if not v:
        return None
    try:
        return datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None


# (fetched at, positions by uniqueId, device by uniqueId)
_cache: tuple[float, dict[str, Position], dict[str, dict]] | None = None
_lock = asyncio.Lock()


async def _snapshot() -> tuple[dict[str, Position], dict[str, dict]]:
    """(newest position per uniqueId, every device by uniqueId), cached."""
    global _cache
    async with _lock:
        if _cache and time.monotonic() - _cache[0] < CACHE_SECONDS:
            return _cache[1], _cache[2]
        async with _client() as c:
            devices = (await c.get("/api/devices")).raise_for_status().json()
            # No parameters: the newest position of every device this account sees.
            positions = (await c.get("/api/positions")).raise_for_status().json()
        unique_by_id = {d["id"]: str(d.get("uniqueId", "")) for d in devices}
        by_unique = {str(d.get("uniqueId", "")): d for d in devices}
        out: dict[str, Position] = {}
        for p in positions:
            uid = unique_by_id.get(p.get("deviceId"))
            fixed = _parse_time(p.get("fixTime") or p.get("deviceTime"))
            if not uid or fixed is None or not p.get("valid", True):
                continue
            speed = p.get("speed")
            course = p.get("course")
            out[uid] = Position(
                unique_id=uid,
                lat=float(p["latitude"]),
                lng=float(p["longitude"]),
                speed_kmph=round(float(speed) * KNOTS_TO_KMPH, 1) if speed is not None else None,
                heading_deg=int(course) % 360 if course is not None else None,
                fixed_at=fixed,
            )
        _cache = (time.monotonic(), out, by_unique)
        return out, _cache[2]


async def latest_positions(school_id: str, unique_ids: list[str], names: dict[str, str] | None = None) -> dict[str, Position]:
    """Newest position for each of this school's devices.

    Registers any device Traccar does not know yet (named after its route),
    since Traccar drops reports from unknown devices, and claims an unclaimed
    one for this school. A device claimed by another school yields nothing.
    Never raises: an unreachable Traccar means no new positions, and the screens
    fall back to the pings already stored."""
    global _cache
    if not configured() or not unique_ids:
        return {}
    try:
        positions, devices = await _snapshot()
        mine: list[str] = []
        changed = False
        async with _client() as c:
            for uid in unique_ids:
                d = devices.get(uid)
                if d is None:
                    r = await c.post("/api/devices", json={
                        "name": (names or {}).get(uid) or uid, "uniqueId": uid,
                        "attributes": {SCHOOL_ATTR: school_id},
                    })
                    if r.status_code >= 400:
                        log.warning("traccar: could not register device %s: %s %s", uid, r.status_code, r.text[:200])
                    changed = True
                    continue
                owner = (d.get("attributes") or {}).get(SCHOOL_ATTR)
                if owner and owner != school_id:
                    log.warning("traccar: device %s belongs to another school; ignored", uid)
                    continue
                if not owner:
                    claimed = {**d, "attributes": {**(d.get("attributes") or {}), SCHOOL_ATTR: school_id}}
                    r = await c.put(f"/api/devices/{d['id']}", json=claimed)
                    if r.status_code >= 400:
                        log.warning("traccar: could not claim device %s: %s %s", uid, r.status_code, r.text[:200])
                        continue
                    changed = True
                mine.append(uid)
        if changed:
            _cache = None  # the next read sees the new and claimed devices
        return {u: positions[u] for u in mine if u in positions}
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as e:
        log.warning("traccar: read failed: %s", e)
        return {}
