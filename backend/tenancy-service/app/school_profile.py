"""The school's own profile, started at provisioning.

The principal's Setup > General page keeps the school's profile in the ERP's
``general`` setting document (``school_settings``, the same database as
``schools``). Add School asks for the country, state, city, pincode, address,
phone and board, and those used to stop at the tenancy record (or, for state,
country and pincode, nowhere at all), so a new principal retyped everything
(BUG-014, BUG-015). Provisioning now writes them into that document, in the
spellings and shapes the profile's own rules use (erp-service
app/setting_rules.py), so the first profile save is not refused for them.
The logo picked on Add School goes in too, as that page stores its own upload,
so every portal shows it from the start.

The document is only ever created here, never changed: ``ON CONFLICT DO
NOTHING`` keeps whatever a school already has.
"""

from __future__ import annotations

import json
import logging
import re

from skolar_common.india_places import CITY_STATE, STATE_CITIES, canonical_state
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.schemas import SchoolCreate, SchoolProfileSeed

log = logging.getLogger(__name__)

#: The School Profile's "Affiliation board" choices (Setup > General).
PROFILE_BOARDS = ("CBSE", "ICSE", "State Board", "IB", "IGCSE")
#: Content-bank codes for the two national boards; every other school board the
#: bank holds is a state board ("mh-sb", "tn-sb", "ap-ts").
_BANK_PROFILE_BOARD = {"cbse": "CBSE", "cisce": "ICSE"}
_PLACE = re.compile(r"[A-Za-z][A-Za-z .'\-]{1,79}")
_COUNTRY = re.compile(r"[A-Za-z][A-Za-z .'&()\-]{1,79}")
_PINCODE = re.compile(r"[1-9][0-9]{5}")
_POSTCODE = re.compile(r"[A-Za-z0-9][A-Za-z0-9 \-]{1,11}")
#: The logo as Setup > General keeps it (the portal's lib/school-branding.ts):
#: an inline data URL of one of these image types, from a file under 512 KB.
LOGO_TYPES = ("png", "jpeg", "webp", "gif", "svg+xml")
_LOGO = re.compile(
    r"data:image/(" + "|".join(re.escape(t) for t in LOGO_TYPES) + r");base64,[A-Za-z0-9+/]+={0,2}"
)
#: 512 KB as base64 (4 characters per 3 bytes) plus the data URL's header.
LOGO_MAX_CHARS = (512 * 1024 * 4) // 3 + 64


def _clean(v: str | None) -> str:
    return " ".join(str(v or "").split())


def canonical_board(raw: str | None) -> str | None:
    """A board as the profile spells it, or None if it is not one of the list.

    Read without regard to case, and a content-bank code for a national board
    ("cbse", "cisce") is taken as that board: Add School's own school.board takes
    the code "cbse", and the same word was refused here for not being "CBSE"."""
    v = _clean(raw)
    if not v:
        return None
    for label in PROFILE_BOARDS:
        if label.lower() == v.lower():
            return label
    return _BANK_PROFILE_BOARD.get(v.lower())


def profile_board(seed_board: str | None, bank_code: str | None) -> str | None:
    """The profile's board: the one chosen, else the bank board's kind."""
    if seed_board:
        return canonical_board(seed_board) or seed_board
    if bank_code:
        return _BANK_PROFILE_BOARD.get(bank_code, "State Board")
    return None


def india_phone(raw: str) -> str:
    """An Indian number as the profile stores it, 10 digits: +91 / 91 / 0 dropped."""
    d = raw.replace(" ", "").replace("-", "")
    if d.startswith("+91"):
        return d[3:]
    if len(d) == 12 and d.startswith("91"):
        return d[2:]
    if len(d) == 11 and d.startswith("0"):
        return d[1:]
    return d


def problem(school: SchoolCreate, seed: SchoolProfileSeed | None) -> str | None:
    """Why this place and board cannot go into the profile, or None.

    The same refusals the School Profile gives (setting_rules.profile_field_problem),
    for the fields Add School has: an Indian state from the list, a listed city
    under its own state, a six-digit pincode."""
    if seed is None:
        return None
    if seed.board and canonical_board(seed.board) is None:
        return f"Choose the board from the list ({', '.join(PROFILE_BOARDS)})."
    logo = seed.logo_url
    if logo and (len(logo) > LOGO_MAX_CHARS or not _LOGO.fullmatch(logo)):
        return "The logo must be a PNG, JPG, WEBP, GIF or SVG image under 512 KB."
    country = _clean(seed.country)
    if not _COUNTRY.fullmatch(country):
        return "The country takes letters only."
    state, city, pin = _clean(seed.state), _clean(school.city), _clean(seed.pincode)
    if country.lower() == "india":
        canon = canonical_state(state) if state else None
        if state and canon is None:
            return f"“{state}” is not a state or union territory of India. Choose it from the list."
        if city:
            home = CITY_STATE.get(city.lower())
            if canon and home and home != canon:
                return f"{city} is in {home}, not {canon}."
            own = STATE_CITIES.get(canon or "", [])
            listed = home is not None or any(c.lower() == city.lower() for c in own)
            if not listed:
                # A town the list does not carry, typed: a name, and not a state.
                if not _PLACE.fullmatch(city):
                    return "The city takes letters only."
                named = canonical_state(city)
                if named and named != canon:
                    return f"{named} is a state, not a city{f' of {canon}' if canon else ''}."
        if pin and not _PINCODE.fullmatch(pin):
            return "An Indian pincode is 6 digits and does not start with 0."
    else:
        if state and not _PLACE.fullmatch(state):
            return "The state takes letters only."
        if city and not _PLACE.fullmatch(city):
            return "The city takes letters only."
        if pin and not _POSTCODE.fullmatch(pin):
            return "Enter the postal code as letters and digits, up to 12."
    return None


def general_document(school: SchoolCreate, seed: SchoolProfileSeed | None) -> dict:
    """The ``general`` document for a new school: only fields that are known.

    Empty values are left out rather than stored blank, so the principal's page
    shows its own defaults (India, its currency) for whatever was not given."""
    country = _clean(seed.country) if seed else ""
    india = (country or "India").lower() == "india"
    state, city = _clean(seed.state if seed else None), _clean(school.city)
    if india and state:
        state = canonical_state(state) or state
        listed = next((c for c in STATE_CITIES.get(state, []) if c.lower() == city.lower()), None)
        city = listed or city
    phone = _clean(school.phone)
    if india and phone:
        phone = india_phone(phone)
    doc = {
        "schoolName": _clean(school.name),
        "address": _clean(school.address),
        "city": city,
        "state": state,
        "country": country,
        "pincode": _clean(seed.pincode if seed else None).upper(),
        "phone": phone,
        "board": profile_board(seed.board if seed else None, school.board) or "",
    }
    # The keys the principal's page reads and every portal's logo comes from
    # (erp-service GET /school-branding); the name only travels with a logo.
    if seed and seed.logo_url:
        doc["logoUrl"] = seed.logo_url
        doc["logoName"] = _clean(seed.logo_name) or "School logo"
    return {k: v for k, v in doc.items() if v}


_SEED = text(
    "INSERT INTO school_settings (school_id, key, value) "
    "VALUES (CAST(:s AS uuid), 'general', CAST(:v AS jsonb)) "
    "ON CONFLICT (school_id, key) DO NOTHING"
)


async def seed_general(db, school_id: str, value: dict) -> bool:
    """Create the school's profile document unless it has one. True when written.

    In a savepoint, inside the provisioning transaction: a server whose database
    has no ERP tables (a bare tenancy test database) still onboards the school,
    and the caller is told the profile was not started rather than the whole
    onboarding failing over it."""
    if not value:
        return False
    try:
        async with db.begin_nested():
            res = await db.execute(_SEED, {"s": str(school_id), "v": json.dumps(value)})
    except SQLAlchemyError:
        log.warning("Could not start the school profile for %s", school_id, exc_info=True)
        return False
    return bool(getattr(res, "rowcount", 0))
