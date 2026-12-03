"""Aadhaar at admission: a per-school setting (Principal TEST 2 BUG-007).

Aadhaar cannot be made compulsory for school admission everywhere in India, so
it is the school's choice: Admission Settings saves
``admission_settings.require_aadhaar``. It is ON unless the school turned it off
(a school that never saved the setting requires it).

When it is on, a student admitted from a form (Start Admission, Students > Add
Student, the Android app's Add Student) carries three Aadhaar numbers in its
profile: the student's (``aadhar``, or ``aadhaar`` as the Students page writes
it), the father's (``fatherAadhar``) and the mother's (``motherAadhar``). Each
is 12 digits and does not start with 0 or 1, and is stored as the 12 digits.
The form checks this beside each box; the API checks it again here so an old
page or another client cannot save without them.

Not checked: a bulk import (Upload Student, the Import dialog, the super-admin
import), which says so with ``?source=import``, and the super-admin's own
platform roll (``?source=platform``). Those rows may come from a sheet without
the numbers, and the school asked that imports keep working; the school fills
the numbers in afterwards. Bulk Import (Students > Import Students) is the
exception: its sheet carries the Add Student form's fields, so its Validate step
applies this same setting to each row (api/routes/migration.py _validate_row)
and names the missing number instead. When the setting is off nothing here
runs, so the fields stay optional exactly as before.

On an edit only the Aadhaar numbers the edit changes are checked: a student
admitted before the setting is not refused for numbers nobody touched, but a
number cannot be cleared or replaced with a wrong one while the setting is on.
"""

from __future__ import annotations

import re

from skolar_common.exceptions import ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

SETTING_KEY = "require_aadhaar"
# Sources whose students are not admitted from a form (see the module docstring).
EXEMPT_SOURCES = frozenset({"import", "platform"})

_AADHAAR = re.compile(r"[2-9][0-9]{11}")

# (field reported to the form, profile keys holding it, whose number). The
# reported names have a capital letter, so they can never be one of the school's
# own custom fields (those keys are lower-case), whose errors share this shape.
STUDENT = ("studentAadhaar", ("aadhar", "aadhaar"), "Student's")
FATHER = ("fatherAadhar", ("fatherAadhar",), "Father's")
MOTHER = ("motherAadhar", ("motherAadhar",), "Mother's")
FIELDS = (STUDENT, FATHER, MOTHER)


def required_by(value: object) -> bool:
    """Whether a stored ``admission_settings`` document requires Aadhaar.
    On unless it says ``require_aadhaar: false``."""
    return not (isinstance(value, dict) and value.get(SETTING_KEY) is False)


async def is_required(db: AsyncSession) -> bool:
    """The signed-in school's setting (the tenant session is already scoped)."""
    value = (await db.execute(text(
        "SELECT value FROM school_settings WHERE key = 'admission_settings' LIMIT 1"
    ))).scalar_one_or_none()
    return required_by(value)


def clean(value: object) -> str:
    """A typed number without the spaces and hyphens people write it with."""
    return re.sub(r"[\s-]", "", str(value or ""))


def problem(value: object, who: str) -> str | None:
    """What is wrong with one number, or None when it is a valid Aadhaar."""
    v = clean(value)
    if not v:
        return f"{who} Aadhaar number is required."
    if not _AADHAAR.fullmatch(v):
        return f"{who} Aadhaar number must be 12 digits and cannot start with 0 or 1."
    return None


def touches(profile: dict | None) -> bool:
    """Whether a profile (or a profile edit) carries any Aadhaar key."""
    return bool(profile) and any(k in profile for _, keys, _ in FIELDS for k in keys)


def check_profile(profile: dict, *, creating: bool, existing: dict | None = None) -> dict:
    """Refuse a profile missing an Aadhaar number, one error per field (the
    shape the forms attach to their boxes). Returns the profile with each
    number written as its 12 digits.

    ``creating``: every number is required. On an edit (``existing`` is the
    stored profile) a number is checked only when the edit changes it: clients
    that send the whole bag back (the Android app's Edit Student) must still be
    able to edit a student admitted without one."""
    out = dict(profile or {})
    before = existing or {}
    errors: list[dict] = []
    for field, keys, who in FIELDS:
        sent = [k for k in keys if k in out]
        if not creating and not any(clean(out[k]) != clean(before.get(k)) for k in sent):
            continue
        # The student's number may sit under either spelling; the first filled one counts.
        value = next((out[k] for k in sent if clean(out[k])), "")
        msg = problem(value, who)
        if msg:
            errors.append({"field": field, "message": msg})
            continue
        for k in sent:
            if clean(out[k]):
                out[k] = clean(out[k])
    if errors:
        raise ValidationError(errors[0]["message"], details={"errors": errors})
    return out
