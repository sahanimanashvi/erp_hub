"""Where an Indian pincode is: its district (the city a form asks for), state and
country, from India Post's public directory.

The admission enquiry form fills City, State and Country from the pincode, and
says at once when a pincode does not exist, instead of saving an address nobody
can find (Principal BUG-52, BUG-54). Looked up here, server side, so the browser
never calls a third party, and kept in a small in-process cache: pincodes do not
move, and a busy admissions desk types the same few dozen all day.

Answers:
  200 {"pincode", "city", "state", "country", "areas": [post office names]}
  404 the pincode is well formed but India Post has no such pincode
  422 not six digits (or starts with 0)
  503 the directory could not be reached; the form lets the office carry on
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import urllib.request
from collections import OrderedDict

from fastapi import APIRouter, Depends
from skolar_common.exceptions import AppError, NotFoundError, ValidationError
from skolar_common.rbac import Principal

from app.api.deps import current_principal

router = APIRouter(prefix="/api/erp", tags=["pincode"])

_DIRECTORY = os.getenv("PINCODE_DIRECTORY_URL") or "https://api.postalpincode.in/pincode/"
_UA = "SkolarBot-ERP/1.0 (admission forms; https://skolarbot.com)"
_PIN = re.compile(r"[1-9][0-9]{5}")
_CACHE: OrderedDict[str, dict | None] = OrderedDict()
_CACHE_MAX = 2000


class LookupUnavailable(AppError):
    status_code = 503
    code = "pincode_lookup_unavailable"


def _fetch(pin: str) -> list:
    """One India Post request. Blocking; raises on a network failure."""
    req = urllib.request.Request(f"{_DIRECTORY}{pin}", headers={"User-Agent": _UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=6) as resp:  # noqa: S310 - fixed directory URL
        return json.loads(resp.read() or b"[]")


def parse(pin: str, payload: list) -> dict | None:
    """India Post's answer as the form wants it, or None for no such pincode."""
    first = payload[0] if isinstance(payload, list) and payload else {}
    offices = first.get("PostOffice") if isinstance(first, dict) else None
    if not offices or str(first.get("Status")) != "Success":
        return None
    o = offices[0]
    # Every post office of a pincode shares its district and state; the names
    # differ, and are offered as the locality.
    areas = sorted({str(x.get("Name") or "").strip() for x in offices if x.get("Name")})
    return {
        "pincode": pin,
        "city": str(o.get("District") or "").strip(),
        "state": str(o.get("State") or "").strip(),
        "country": str(o.get("Country") or "India").strip(),
        "areas": areas[:30],
    }


async def lookup(pin: str) -> dict | None:
    if pin in _CACHE:
        _CACHE.move_to_end(pin)
        return _CACHE[pin]
    try:
        found = parse(pin, await asyncio.to_thread(_fetch, pin))
    except Exception as e:  # noqa: BLE001 - offline, slow or refused: not the office's fault
        raise LookupUnavailable("The pincode directory could not be reached. Type the city and state.") from e
    _CACHE[pin] = found
    if len(_CACHE) > _CACHE_MAX:
        _CACHE.popitem(last=False)
    return found


@router.get("/pincode/{pin}")
async def pincode(pin: str, _: Principal = Depends(current_principal)) -> dict:
    pin = pin.strip()
    if not _PIN.fullmatch(pin):
        raise ValidationError("A pincode is 6 digits and does not start with 0.")
    found = await lookup(pin)
    if found is None:
        raise NotFoundError(f"Pincode {pin} was not found. Check the number.")
    return found
