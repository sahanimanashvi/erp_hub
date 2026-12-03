"""Where bus positions come from: the GPS provider, picked by GPS_PROVIDER.

  traccar     self-hosted Traccar (infra/traccar/), TRACCAR_* settings
  fleettrack  Fleettrack's API, FLEETTRACK_* settings (see fleettrack.py)

Unset means traccar, which is what this module was before the switch existed.
Every provider offers the same three calls, so transport.py never needs to
know which one is behind them:

  configured()        whether positions can be read at all
  missing()           why not, in words for the setup screens (None when live)
  latest_positions()  {device id: Position} for one school's devices
"""

from __future__ import annotations

from types import ModuleType

from app.services.gps import fleettrack, traccar
from app.services.gps.base import Position
from app.settings import get_settings

PROVIDERS: dict[str, tuple[str, ModuleType]] = {
    "traccar": ("Traccar", traccar),
    "fleettrack": ("Fleettrack", fleettrack),
}

# What a route's GPS tracker box should hold, per provider.
DEVICE_HINTS = {
    "traccar": "The tracker's IMEI, or the device identifier shown in the Traccar Client app on the driver's phone.",
    "fleettrack": "The vehicle's ID in Fleettrack (its IMEI or device ID, as Fleettrack shows it).",
}


def provider_key() -> str:
    key = (get_settings().gps_provider or "traccar").strip().lower()
    return key if key in PROVIDERS else "traccar"


def _module() -> ModuleType:
    return PROVIDERS[provider_key()][1]


def configured() -> bool:
    return bool(_module().configured())


def missing() -> str | None:
    return _module().missing()


async def latest_positions(school_id: str, unique_ids: list[str], names: dict[str, str] | None = None) -> dict[str, Position]:
    return await _module().latest_positions(school_id, unique_ids, names)


def status() -> dict:
    """For the setup screens: which provider, and whether it is live."""
    key = provider_key()
    return {
        "provider": key,
        "label": PROVIDERS[key][0],
        "connected": configured(),
        "reason": missing(),
        "device_hint": DEVICE_HINTS[key],
    }


__all__ = ["Position", "configured", "missing", "latest_positions", "status", "provider_key"]
