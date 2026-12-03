"""Fleettrack — bus positions from Fleettrack's API (Fleet Track Telematics).

STATUS: waiting for Fleettrack's API letter. Everything around this module is
in place — the GPS_PROVIDER switch, the FLEETTRACK_* settings, the cache, the
Position every provider returns, and the tracking pages that read it — but the
two pieces that depend on Fleettrack's API are not written yet:

  1. _fetch(): the request that returns each vehicle's latest location.
  2. _parse(): turning one vehicle in that response into a Position.

Until both are, IMPLEMENTED is False and configured() says so: the tracking
pages report "Fleettrack: not connected yet" and keep the office's manual
position entry, rather than looking connected while nothing arrives.

To finish it, from the letter: the base URL and positions endpoint, how a
request authenticates (key header, token, or login), the field that identifies
a vehicle (IMEI, vehicle number or their device id — that is what a route's
GPS tracker box holds), and the names of the latitude / longitude / speed /
heading / time fields and the speed's unit. Then set IMPLEMENTED = True.

If the letter offers a webhook (they push each position to us) instead of, or
as well as, an endpoint we call, that is a receiver route in transport.py
rather than this module; see the note there in _sync_gps.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import httpx

from app.services.gps.base import Position
from app.settings import get_settings

log = logging.getLogger(__name__)

# Flip to True once _fetch and _parse follow Fleettrack's API letter.
IMPLEMENTED = False

CACHE_SECONDS = 10


def configured() -> bool:
    s = get_settings()
    has_auth = bool(s.fleettrack_api_key or (s.fleettrack_user and s.fleettrack_password))
    return IMPLEMENTED and bool(s.fleettrack_api_url) and has_auth


def missing() -> str | None:
    """Why Fleettrack is not live, in words for the setup screens; None when it is."""
    s = get_settings()
    if not IMPLEMENTED:
        return "The Fleettrack connection is waiting for Fleettrack's API details."
    if not s.fleettrack_api_url:
        return "FLEETTRACK_API_URL is not set on the server."
    if not (s.fleettrack_api_key or (s.fleettrack_user and s.fleettrack_password)):
        return "Fleettrack's API key (or user and password) is not set on the server."
    return None


def _client() -> httpx.AsyncClient:
    """An HTTP client for Fleettrack's API.

    The API key is sent as a bearer token for now; the letter says which header
    (or login call) Fleettrack actually expects — adjust here.
    """
    s = get_settings()
    headers = {"Accept": "application/json"}
    auth = None
    if s.fleettrack_api_key:
        headers["Authorization"] = f"Bearer {s.fleettrack_api_key}"
    elif s.fleettrack_user:
        auth = (s.fleettrack_user, s.fleettrack_password or "")
    return httpx.AsyncClient(base_url=(s.fleettrack_api_url or "").rstrip("/"), headers=headers, auth=auth, timeout=8)


async def _fetch(c: httpx.AsyncClient) -> list[dict[str, Any]]:
    """Every vehicle's latest location, as Fleettrack returns it. FROM THE LETTER."""
    raise NotImplementedError("Fleettrack positions endpoint: waiting for the API letter")


def _parse(item: dict[str, Any]) -> Position | None:
    """One vehicle from _fetch as a Position, or None to skip it. FROM THE LETTER.

    unique_id must be the value a route's GPS tracker box holds. Speed goes in
    km/h (base.KNOTS_TO_KMPH if they send knots), heading in degrees 0-359,
    fixed_at as an aware datetime (UTC or with its offset).
    """
    raise NotImplementedError("Fleettrack position fields: waiting for the API letter")


_cache: tuple[float, dict[str, Position]] | None = None
_lock = asyncio.Lock()


async def _snapshot() -> dict[str, Position]:
    """Newest position per vehicle, shared by readers for CACHE_SECONDS."""
    global _cache
    async with _lock:
        if _cache and time.monotonic() - _cache[0] < CACHE_SECONDS:
            return _cache[1]
        async with _client() as c:
            items = await _fetch(c)
        out: dict[str, Position] = {}
        for item in items:
            p = _parse(item)
            if p is not None:
                out[p.unique_id] = p
        _cache = (time.monotonic(), out)
        return out


async def latest_positions(school_id: str, unique_ids: list[str], names: dict[str, str] | None = None) -> dict[str, Position]:
    """Newest position for each of these vehicles. Never raises: an unreachable
    or unexpected API means no new positions, and the pages fall back to the
    stored ones.

    One Fleettrack account per server is assumed for now. If the letter gives
    each school its own account, the credentials move to per-school settings
    and school_id picks them here.
    """
    if not configured() or not unique_ids:
        return {}
    try:
        positions = await _snapshot()
        return {u: positions[u] for u in unique_ids if u in positions}
    except (httpx.HTTPError, KeyError, ValueError, TypeError, NotImplementedError) as e:
        log.warning("fleettrack: read failed: %s", e)
        return {}
