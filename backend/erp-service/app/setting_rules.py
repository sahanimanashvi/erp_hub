"""Rules a school settings document must meet before it is stored.

``PUT /api/erp/settings/{key}`` stores any JSON for any key; most documents are
a screen's own preferences and need no more. A few are printed on documents a
family or the tax office reads, and those are checked here, by key.

``gst_settings`` (Fees > Fee Settings > GST), when GST is switched on: the GSTIN
is a valid 15-character GSTIN whose first two digits are the state code, and
the legal name is a real name. It is printed on every GST invoice, and blank or
"test" / "dummy" text saved silently (Principal BUG-70, BUG-72).

``upi_settings`` (Fees > Fee Settings > UPI), when the UPI ID changes: it has the
shape name@handle and its handle is one a UPI app or bank issues
(skolar_common.upi), the same check Verify VPA runs. A mistyped ID would put a
QR that pays nobody on every fee counter (Principal BUG-71). It is stored as
checked: trimmed, the handle in lower case.

``advance_discount`` (Fees > Fee Settings > advance payment discount), when its
last date changes: a real date, not one already past. An offer that closed the
day it was saved is never shown at the counter (sheet round 9, BUG-38).
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date

from skolar_common import upi
from skolar_common.exceptions import ValidationError

from app.india_places import CITY_STATE, STATE_CITIES, STATE_OF_GST_CODE, canonical_state

GSTIN = re.compile(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]")
# Placeholder words people type to get past a required box.
_JUNK = {"test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "na", "n/a", "nil", "none",
         "asdf", "qwerty", "temp", "legal name", "name", "school", "company"}


def legal_name_problem(name: str) -> str | None:
    """Why a GST legal name cannot be used, or None."""
    n = " ".join((name or "").split())
    if not n:
        return "Enter the legal name, exactly as on the GST registration certificate."
    letters = re.sub(r"[^A-Za-z]", "", n)
    if len(letters) < 3:
        return "The legal name needs at least three letters."
    if n.lower() in _JUNK or len(set(letters.lower())) < 2:
        return "Enter the school's real legal name, as on the GST registration certificate."
    if not re.fullmatch(r"[A-Za-z0-9 .,&()'\-/]+", n):
        return "The legal name can use letters, digits, spaces and . , & ( ) ' - / only."
    return None


# ---- School profile ("general": Setup > School Profile & Branding and the
# School Setup wizard's profile step; Principal BUG-292 to BUG-300) ----------
#
# Round 2 (the re-test failed): a profile saved before these rules was only
# checked on what a save changed, so a profile with no email, phone or address
# kept saving as long as nobody touched those boxes, and "New Delhi" stayed
# under Uttar Pradesh. Now every save of the profile is checked whole: every
# required field filled and every value in its shape. The one save that is not
# a profile save is a logo-only one (the app's logo upload, the super admin's).
PROFILE_REQUIRED = {
    "schoolName": "School name", "schoolCode": "School code", "board": "Affiliation board",
    "address": "Address", "city": "City", "state": "State", "country": "Country",
    "phone": "Phone", "email": "Contact email", "principalName": "Principal name",
}
#: Every field of the profile itself; a save that changes none of them (a logo,
#: the localisation, the theme) is not refused for the profile.
PROFILE_FIELDS = (*PROFILE_REQUIRED, "regNo", "website")
_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}")
_TIMING = re.compile(r"(0?[1-9]|1[0-2]):([0-5][0-9]) ?(AM|PM) ?- ?(0?[1-9]|1[0-2]):([0-5][0-9]) ?(AM|PM)", re.I)
#: 4 to 15 letters and digits, at least one digit, a "-" or "/" only between
#: groups; kept upper case. "DPS" alone is a name, not a code (BUG-297).
_SCHOOL_CODE = re.compile(r"(?=.*[0-9])[A-Z0-9]+([/\-][A-Z0-9]+)*")
SCHOOL_CODE_MIN, SCHOOL_CODE_MAX = 4, 15
_PLACE = re.compile(r"[A-Za-z][A-Za-z .'\-]{1,79}")

#: The currency a country's schools bill in (the portal's lib/school-profile.ts);
#: the profile's currency follows its country (BUG-300).
COUNTRY_CURRENCY = {
    "India": "Indian Rupee (₹)", "United Arab Emirates": "UAE Dirham (د.إ)", "Singapore": "Singapore Dollar (S$)",
    "United States": "US Dollar ($)", "United Kingdom": "Pound Sterling (£)", "Canada": "Canadian Dollar (C$)",
    "Australia": "Australian Dollar (A$)", "New Zealand": "New Zealand Dollar (NZ$)", "Ireland": "Euro (€)",
    "Qatar": "Qatari Riyal (QR)", "Saudi Arabia": "Saudi Riyal (SR)", "Kuwait": "Kuwaiti Dinar (KD)",
    "Bahrain": "Bahraini Dinar (BD)", "Oman": "Omani Rial (OMR)", "Nepal": "Nepalese Rupee (Rs)",
    "Bhutan": "Bhutanese Ngultrum (Nu)", "Bangladesh": "Bangladeshi Taka (৳)", "Sri Lanka": "Sri Lankan Rupee (Rs)",
    "Pakistan": "Pakistani Rupee (Rs)", "Malaysia": "Malaysian Ringgit (RM)", "Indonesia": "Indonesian Rupiah (Rp)",
    "Thailand": "Thai Baht (฿)", "Philippines": "Philippine Peso (₱)", "Vietnam": "Vietnamese Dong (₫)",
    "China": "Chinese Yuan (¥)", "Hong Kong": "Hong Kong Dollar (HK$)", "Japan": "Japanese Yen (¥)",
    "South Korea": "South Korean Won (₩)", "South Africa": "South African Rand (R)", "Kenya": "Kenyan Shilling (KSh)",
    "Nigeria": "Nigerian Naira (₦)", "Ghana": "Ghanaian Cedi (GH₵)", "Tanzania": "Tanzanian Shilling (TSh)",
    "Egypt": "Egyptian Pound (E£)", "Germany": "Euro (€)", "France": "Euro (€)", "Netherlands": "Euro (€)",
    "Switzerland": "Swiss Franc (CHF)", "Sweden": "Swedish Krona (kr)", "Norway": "Norwegian Krone (kr)",
    "Denmark": "Danish Krone (kr)", "Spain": "Euro (€)", "Italy": "Euro (€)", "Portugal": "Euro (€)",
    "Brazil": "Brazilian Real (R$)", "Mexico": "Mexican Peso (MX$)", "Mauritius": "Mauritian Rupee (Rs)",
}


def _minutes(h: str, m: str, ampm: str) -> int:
    return (int(h) % 12 + (12 if ampm.upper() == "PM" else 0)) * 60 + int(m)


def _norm(d: dict | None, k: str) -> str:
    return " ".join(str((d or {}).get(k) or "").split())


def is_profile_save(value: dict, before: dict | None) -> bool:
    """Whether a save touches the school's profile (anything but a logo-only,
    theme-only or localisation-only change of a profile already stored)."""
    if not before:
        return True
    # A key left out of the document is a field emptied: PUT replaces the document.
    return any(_norm(value, k).lower() != _norm(before, k).lower() for k in PROFILE_FIELDS)


def _words(s: str) -> str:
    return " " + " ".join(re.findall(r"[a-z]+", s.lower())) + " "


def state_named_in(city: str) -> str | None:
    """A state or union territory named in whole words inside a typed city,
    "South Delhi" or "Delhi NCR" (Principal BUG-039), or None."""
    padded = _words(city)
    return next((s for s in STATE_CITIES if _words(s) in padded), None)


def profile_field_problem(value: dict) -> tuple[str, str] | None:
    """The first field of a whole profile that is missing or not in its shape,
    as (field, why), or None. Every field is checked, touched or not."""

    def v(k: str) -> str:
        return _norm(value, k)

    for k, label in PROFILE_REQUIRED.items():
        if not v(k):
            return k, f"{label} is required."
    if not _EMAIL.fullmatch(v("email")):
        return "email", "Enter a valid contact email, like office@school.edu.in."
    india = v("country").lower() == "india"
    raw = v("phone")
    if india:
        if not re.fullmatch(r"[0-9]{10}", raw):
            return "phone", "The phone number is exactly 10 digits, numbers only."
        if raw.startswith("0"):
            return "phone", "Enter the phone without the leading 0: exactly 10 digits."
    elif not re.fullmatch(r"\+?[0-9]{7,15}", raw.replace(" ", "")):
        return "phone", "Enter the phone as 7 to 15 digits (a + in front is allowed)."
    code = v("schoolCode")
    if not (SCHOOL_CODE_MIN <= len(code) <= SCHOOL_CODE_MAX) or not _SCHOOL_CODE.fullmatch(code):
        return "schoolCode", (f"The school code is {SCHOOL_CODE_MIN} to {SCHOOL_CODE_MAX} capital letters and digits "
                              "with at least one digit, like DPS01 or 12345.")
    if v("regNo") and not re.fullmatch(r"(?=.*[0-9])[A-Za-z0-9][A-Za-z0-9 ./\-]{2,39}", v("regNo")):
        return "regNo", "The registration number is letters and digits (with . / - ), not an email address."
    if not re.fullmatch(r"[A-Za-z][A-Za-z .'\-]{1,79}", v("principalName")):
        return "principalName", "The principal's name takes letters only."
    if v("website") and not re.fullmatch(r"(https?://)?[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+(/\S*)?", v("website")):
        return "website", "Enter the website as an address, like www.school.edu.in."
    if india:
        state = canonical_state(v("state"))
        if state is None:
            return "state", f"“{v('state')}” is not a state or union territory of India. Choose it from the list."
        city = v("city")
        home = CITY_STATE.get(city.lower())
        if home and home != state:
            return "city", f"{city} is in {home}, not {state}."
        listed = any(c.lower() == city.lower() for c in STATE_CITIES.get(state, []))
        if not listed:
            # "Other": a town the list does not carry, typed. A name, and not
            # another state's (a state typed as the city is the same mistake).
            if not _PLACE.fullmatch(city):
                return "city", "The city takes letters only."
            named = canonical_state(city)
            if named and named != state:
                return "city", f"{named} is a state, not a city of {state}."
            inside = state_named_in(city)
            if inside and inside != state:
                return "city", f"{city} names {inside}, not a town in {state}."
    elif not _PLACE.fullmatch(v("city")):
        return "city", "The city takes letters only."
    return None


#: The school's own place, both optional (sheet round 10, BUG-68): its pincode
#: and its map location, which the Admissions catchment map measures distances
#: from. Without them the school is placed by the pincode in its address, else
#: by its city's centre.
LOCATION_FIELDS = ("pincode", "latitude", "longitude")
_PINCODE = re.compile(r"[1-9][0-9]{5}")
#: India's mainland and islands, loosely: a point outside is a typo or a swap.
INDIA_LAT, INDIA_LNG = (6.0, 37.5), (68.0, 97.5)


def _coord(raw: object) -> float | None:
    """A typed coordinate as a number, or None when it is not one."""
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    try:
        return float(str(raw).strip())
    except ValueError:
        return None


def school_location(value: dict | None) -> tuple[float, float] | None:
    """The map location saved in a profile, when both halves are there and in range."""
    d = value or {}
    if not _norm(d, "latitude") or not _norm(d, "longitude"):
        return None
    lat, lng = _coord(d.get("latitude")), _coord(d.get("longitude"))
    if lat is None or lng is None or not -90 <= lat <= 90 or not -180 <= lng <= 180:
        return None
    return lat, lng


def school_pincode(value: dict | None) -> str:
    """The pincode saved in a profile, when it is one, else ""."""
    pin = _norm(value, "pincode")
    return pin if _PINCODE.fullmatch(pin) else ""


def location_problem(value: dict) -> tuple[str, str] | None:
    """Why the pincode or the map location cannot be saved, as (field, why), or None.
    Both are optional; a location is both numbers or neither."""
    pin = _norm(value, "pincode")
    if pin:
        if not pin.isdigit():
            return "pincode", "A pincode is digits only."
        if len(pin) != 6:
            return "pincode", "A pincode is 6 digits."
        if not _PINCODE.fullmatch(pin):
            return "pincode", "A pincode does not start with 0."
    lat_raw, lng_raw = _norm(value, "latitude"), _norm(value, "longitude")
    if not lat_raw and not lng_raw:
        return None
    if not lat_raw:
        return "latitude", "Enter the latitude too, or clear the longitude."
    if not lng_raw:
        return "longitude", "Enter the longitude too, or clear the latitude."
    lat, lng = _coord(lat_raw), _coord(lng_raw)
    if lat is None or not -90 <= lat <= 90:
        return "latitude", "The latitude is a number from -90 to 90, like 28.6139."
    if lng is None or not -180 <= lng <= 180:
        return "longitude", "The longitude is a number from -180 to 180, like 77.2090."
    if _norm(value, "country").lower() in ("", "india"):
        if not (INDIA_LAT[0] <= lat <= INDIA_LAT[1] and INDIA_LNG[0] <= lng <= INDIA_LNG[1]):
            return "latitude", ("That point is outside India. Check the latitude (about 6 to 37) and the "
                                "longitude (about 68 to 97): they may be the wrong way round.")
    return None


def profile_problem(value: dict, before: dict | None = None) -> str | None:
    """Why a school profile cannot be saved, or None.

    A save that touches the profile is checked whole (required fields and
    shapes, BUG-292 to BUG-297). The pass line, the class timing and the
    school's pincode and map location are checked when they change."""

    old = before or {}

    def moved(k: str) -> bool:
        return not before or (k in value and _norm(value, k).lower() != _norm(old, k).lower())

    if is_profile_save(value, before):
        found = profile_field_problem(value)
        if found:
            return found[1]
    # The school's pincode and map location, checked when any of them changes.
    if not before or any(_norm(value, k) != _norm(old, k) for k in LOCATION_FIELDS):
        found = location_problem(value)
        if found:
            return found[1]
    if moved("passingMarks") and _norm(value, "passingMarks"):
        try:
            pm = float(_norm(value, "passingMarks"))
        except ValueError:
            return "Passing marks are a percentage from 0 to 100."
        if not 0 <= pm <= 100:
            return "Passing marks are a percentage from 0 to 100."
    if moved("classTiming") and _norm(value, "classTiming"):
        m = _TIMING.fullmatch(_norm(value, "classTiming"))
        if not m:
            return "Give the class timing as a start and end time, like 08:30 AM - 02:30 PM."
        if _minutes(m.group(4), m.group(5), m.group(6)) <= _minutes(m.group(1), m.group(2), m.group(3)):
            return "The school day has to end after it starts."
    return None


def profile_complete(stored: dict | None) -> tuple[bool, str | None]:
    """Whether a stored profile is complete, as Setup Checklist / School Setup
    reads it: the same rules a save is held to, not "a name and a country"
    (BUG-294). The second value says what is still wrong."""
    found = profile_field_problem(stored or {})
    return (found is None, found[1] if found else None)


# ---- Print Header / Footer ("print_header_footer"; Principal BUG-319, BUG-320, BUG-323)
PRINT_MARGIN_MAX = 50
# A line or two of small print; 200 still ran a footer to five lines (BUG-323).
PRINT_FOOTER_MAX = 120
PRINT_LINE_MAX = 150


def print_problem(value: dict, before: dict | None = None) -> str | None:
    """Why a letterhead cannot be saved, or None; each rule when its part changes."""
    old = before or {}
    h, f, pg = value.get("header") or {}, value.get("footer") or {}, value.get("page") or {}
    oh, of, opg = old.get("header") or {}, old.get("footer") or {}, old.get("page") or {}
    first = not old

    def moved(new: dict, prev: dict, *ks: str) -> bool:
        return first or any(new.get(k) != prev.get(k) for k in ks)

    if moved(pg, opg, "margins") and pg.get("margins") is not None:
        m = pg.get("margins") or {}
        for side in ("top", "bottom", "left", "right"):
            x = m.get(side)
            if not isinstance(x, (int, float)) or isinstance(x, bool) or x != int(x) or not 0 <= x <= PRINT_MARGIN_MAX:
                return f"Margins are whole millimetres from 0 to {PRINT_MARGIN_MAX}: check the {side} margin."
    if moved(f, of, "footerText") and len(str(f.get("footerText") or "")) > PRINT_FOOTER_MAX:
        return f"The footer text can be at most {PRINT_FOOTER_MAX} characters."
    for part, prev, keys in ((h, oh, ("tagline", "addressLine", "contactLine")), (f, of, ("sealNote",))):
        for k in keys:
            if moved(part, prev, k) and len(str(part.get(k) or "")) > PRINT_LINE_MAX:
                return f"Header and footer lines can be at most {PRINT_LINE_MAX} characters."
    if moved(h, oh, "showName", "showLogo", "logoUrl", "logoLabel") and h:
        shows_name = h.get("showName") is not False
        shows_logo = h.get("showLogo") is not False and h.get("headerLayout") != "Minimal"
        if not shows_name and not (shows_logo and (str(h.get("logoUrl") or "").strip() or str(h.get("logoLabel") or "").strip())):
            return "Show the school name or the logo, or the header prints empty."
    return None


# ---- Notification templates ("notification_templates"; Principal BUG-324, BUG-326)
_GLUED = re.compile(r"[A-Za-z]\{[a-z_]+\}|\{[a-z_]+\}[A-Za-z]")
_VARIABLE = re.compile(r"\{[a-z_]+\}")


def _word_char(c: str) -> bool:
    """A letter, digit or vowel sign in any script: "पे{x}" is glued too."""
    return bool(c) and unicodedata.category(c)[0] in ("L", "N", "M")


def glued_variable(text: str) -> str | None:
    """The first variable with a word character straight before or after it,
    with those characters ("e{school_name}a"), or None (Principal BUG-324)."""
    t = str(text or "")
    for m in _VARIABLE.finditer(t):
        before = t[m.start() - 1] if m.start() else ""
        after = t[m.end()] if m.end() < len(t) else ""
        if _word_char(before) or _word_char(after):
            return (before if _word_char(before) else "") + m.group(0) + (after if _word_char(after) else "")
    return None


def template_problem(text: str) -> str | None:
    """A variable set inside a word ("Ple{school_name}ase"), or a brace left
    open, would reach parents as broken text."""
    t = str(text or "")
    stripped = re.sub(r"\{[a-z_]+\}", "", t)
    if "{" in stripped or "}" in stripped:
        return "A { or } is left unpaired. Each variable is written as {name}."
    glued = glued_variable(t)
    if glued:
        return f"{glued}: a variable sits inside a word. Put a space around it."
    return None


def templates_problem(value: dict, before: dict | None = None) -> str | None:
    """Each event's wording, checked when it changes."""
    old = {str(e.get("key")): e for e in ((before or {}).get("events") or []) if isinstance(e, dict)}
    for e in value.get("events") or []:
        if not isinstance(e, dict):
            continue
        prev = old.get(str(e.get("key"))) or {}
        for k in ("subject", "emailBody", "smsBody"):
            if e.get(k) != prev.get(k):
                why = template_problem(e.get(k) or "")
                if why:
                    return f"{e.get('name') or e.get('key')}: {why}"
    return None


# ---- Member departments ("member_departments"; Principal BUG-346)
# Members & Access > Add / Edit Member picks a department from the school's list
# for someone with no staff record; a membership has no department column, so
# it is kept here as {"by_user": {user_id: department}}. Someone with a staff
# record has it saved on that record instead.
MEMBER_DEPT_MAX = 128


def member_departments_problem(value: dict, before: dict | None = None) -> str | None:
    by_user = value.get("by_user")
    if by_user is None:
        return None
    if not isinstance(by_user, dict):
        return "Member departments are saved as one department per member."
    old = (before or {}).get("by_user") or {}
    for uid, dept in by_user.items():
        if isinstance(old, dict) and old.get(uid) == dept:
            continue
        if not isinstance(dept, str) or not dept.strip():
            return "Choose a department from the list, or Not assigned."
        if len(dept) > MEMBER_DEPT_MAX:
            return f"A department name can be at most {MEMBER_DEPT_MAX} characters."
    return None


# ---- Notification configuration ("notification-config"; Principal BUG-329, BUG-332)
ATTENDANCE_OUT_MIN, ATTENDANCE_OUT_MAX = 5, 240
_ALERT_TIME = re.compile(r"(0?[1-9]|1[0-2]):[0-5][0-9] ?(AM|PM)", re.I)


def notification_config_problem(value: dict, before: dict | None = None) -> str | None:
    old = before or {}
    if value.get("absentTime") != old.get("absentTime") and not _ALERT_TIME.fullmatch(str(value.get("absentTime") or "").strip()):
        return "Give the absent alert time as a time of day, like 11:15 AM."
    if value.get("attendanceOutMinutes") != old.get("attendanceOutMinutes"):
        raw = str(value.get("attendanceOutMinutes") or "").strip()
        if not raw.isdigit() or not ATTENDANCE_OUT_MIN <= int(raw) <= ATTENDANCE_OUT_MAX:
            return f"The attendance-out delay is a whole number of minutes from {ATTENDANCE_OUT_MIN} to {ATTENDANCE_OUT_MAX}."
    return None


def canonicalise_profile(value: dict) -> None:
    """Values stored in one spelling, however they were typed.

    - An Indian state as the list spells it: "UP", "u.p.", "uttar  pradesh" are
      "Uttar Pradesh"; "J&K" and "NCT of Delhi" likewise. A listed city takes
      the list's spelling too ("new delhi" is "New Delhi").
    - An Indian phone as its 10 digits: "+91 98765-43210" is "9876543210". Only
      a +91 / 0 in front and spaces or dashes are dropped; letters and other
      symbols stay, and are refused.
    - The school code upper case.
    - The currency is the country's (BUG-300)."""

    country = str(value.get("country") or "India").strip()
    india = country.lower() == "india"
    if india and value.get("state"):
        found = canonical_state(str(value["state"]))
        if found:
            value["state"] = found
            city = " ".join(str(value.get("city") or "").split())
            listed = next((c for c in STATE_CITIES.get(found, []) if c.lower() == city.lower()), None)
            if listed:
                value["city"] = listed
    if india and isinstance(value.get("phone"), str):
        raw = value["phone"].strip()
        if re.fullmatch(r"(\+?91[ \-]?|0)?[0-9][0-9 \-]{8,14}", raw):
            digits = re.sub(r"[ \-]", "", raw)
            if digits.startswith("+91"):
                digits = digits[3:]
            elif len(digits) == 12 and digits.startswith("91"):
                digits = digits[2:]
            elif len(digits) == 11 and digits.startswith("0"):
                digits = digits[1:]
            value["phone"] = digits
    if isinstance(value.get("schoolCode"), str):
        value["schoolCode"] = value["schoolCode"].strip().upper()
    # The pincode as its digits, a map location as two numbers to six places
    # (about 10 cm); a value that is not a number stays as typed, and is refused.
    if isinstance(value.get("pincode"), str):
        value["pincode"] = re.sub(r"\s+", "", value["pincode"])
    for k in ("latitude", "longitude"):
        raw = value.get(k)
        if raw is None or isinstance(raw, bool):
            continue
        if not str(raw).strip():
            value[k] = ""
            continue
        n = _coord(raw)
        if n is not None:
            value[k] = round(n, 6)
    if country in COUNTRY_CURRENCY:
        value["currency"] = COUNTRY_CURRENCY[country]


def gst_state_problem(gst: dict, profile_state: str | None) -> str | None:
    """A GSTIN registered in one state for a school whose address is in another.

    A school in New Delhi printed "GSTIN 09... Uttar Pradesh" on its invoices
    (Parent BUG-050): education is supplied where the school is, so its GSTIN is
    the one registered in the school's own state, whose code is the GSTIN's
    first two digits (Delhi 07, Uttar Pradesh 09).
    """
    gstin = str(gst.get("gstin") or "").strip().upper()
    registered = STATE_OF_GST_CODE.get(gstin[:2])
    school = canonical_state(str(profile_state or "")) if profile_state else None
    if not registered or not school or registered == school:
        return None
    return (f"This GSTIN is registered in {registered} (code {gstin[:2]}), but the school's address is in {school}. "
            f"Use the school's {school} registration, or correct the address in School Profile.")


def advance_problem(value: dict, before: dict | None = None, today: date | None = None) -> str | None:
    """The offer's last date, checked only when this save changes it, so a school
    switching an old, lapsed offer off is not refused for its date."""
    last = str(value.get("last_date") or "").strip()[:10]
    if not last or last == str((before or {}).get("last_date") or "").strip()[:10]:
        return None
    try:
        day = date.fromisoformat(last)
    except ValueError:
        return "The offer's last date is not a date."
    if day < (today or date.today()):
        return "The offer cannot end on a date that has already passed."
    return None


def check(key: str, value: dict, before: dict | None = None) -> None:
    """``before``: the document as stored. Switching GST on checks everything;
    with GST already on, a save is checked on the fields it changes, so a school
    changing its rate is not refused for a legal name saved before this rule."""
    if key == "notification-config":
        why = notification_config_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key == "notification_templates":
        why = templates_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key == "member_departments":
        why = member_departments_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key == "print_header_footer":
        why = print_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key == "upi_settings":
        vpa = str(value.get("vpa") or "").strip()
        if vpa and vpa != str((before or {}).get("vpa") or "").strip():
            found = upi.check_vpa(vpa)
            if found.problem:
                raise ValidationError(found.problem)
            value["vpa"] = found.vpa
        return
    if key == "advance_discount":
        why = advance_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key == "general":
        canonicalise_profile(value)
        why = profile_problem(value, before)
        if why:
            raise ValidationError(why)
        return
    if key != "gst_settings" or not value.get("enabled"):
        return
    old = before or {}
    full = before is None or not old.get("enabled")

    def moved(*fields: str) -> bool:
        return full or any(str(value.get(f) or "").strip().upper() != str(old.get(f) or "").strip().upper() for f in fields)

    gstin = str(value.get("gstin") or "").strip().upper()
    if moved("gstin", "state_code"):
        if not GSTIN.fullmatch(gstin):
            raise ValidationError("That GSTIN is not in the 15-character format.")
        code = str(value.get("state_code") or "").strip()
        if code and gstin[:2] != code:
            raise ValidationError("The GSTIN's first two digits should be the state code.")
    if moved("legal_name"):
        why = legal_name_problem(str(value.get("legal_name") or ""))
        if why:
            raise ValidationError(why)
