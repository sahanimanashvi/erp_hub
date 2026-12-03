"""System SMS templates: the school's own wording and DLT id for automatic SMS.

Setup > System SMS Template saves one template per event (``module_records``,
module ``cfg-system-sms-template``: ``name``, ``dlt``, ``smsBody``, ``enabled``).
Nothing read them: an automatic SMS went out as "<title>\\n<body>" with no DLT
template id, and Indian operators drop a bulk SMS that names none (sheet round
10, BUG-43). This is the one place a sender asks for the SMS an event sends:

    text, dlt = await sms_for_event(db, school_id, "Fee Payment",
                                    values={"student_name": "Asha", ...},
                                    fallback="Payment received\\nReceipt R-1 ...")

* An ENABLED template for the event: its body with the ``{placeholder}`` names
  filled in, and its DLT id.
* No template, a disabled one, or one with no body: the fallback text exactly,
  and no DLT id - what the event sent before this existed.
* An unknown placeholder is left as written (same rule as Notification
  Templates): a school that typed ``{studnet_name}`` sees it and mends it.
* ``{school_name}`` is filled from the school's record when the sender did not
  give it.
* Never raises, and runs its query in a SAVEPOINT, so a lookup that fails sends
  the fallback and leaves the caller's transaction alone.

Only the events in ``EVENTS`` with ``automatic=True`` have a sender that calls
this. The others are on the picker because schools register DLT templates for
them; the screen says they are not sent automatically yet.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.system_sms")

MODULE = "cfg-system-sms-template"


@dataclass(frozen=True)
class SystemEvent:
    name: str  # what the picker shows and the record's ``name`` holds
    automatic: bool  # a sender fills this template today
    variables: tuple[str, ...]


# Order is the picker's. The two last ones were sent automatically without
# being on the picker, so their SMS could never carry a DLT id.
EVENTS: tuple[SystemEvent, ...] = (
    SystemEvent("New Admission", False, ()),
    SystemEvent("Fee Payment", True,
                ("student_name", "amount_paid", "receipt_no", "balance", "invoice_title", "school_name")),
    SystemEvent("Attendance In", False, ()),
    SystemEvent("Attendance Out", False, ()),
    SystemEvent("Birthday", False, ()),
    SystemEvent("Leave Apply", True, ("student_name", "leave_type", "from_date", "to_date", "school_name")),
    SystemEvent("Result Publish", True, ("exam_name", "school_name")),
    SystemEvent("Student Absent", True, ("student_name", "date", "school_name")),
    SystemEvent("Admission Enquiry", True, ("parent_name", "student_name", "class_name", "school_name")),
)
BY_NAME = {e.name: e for e in EVENTS}

FEE_PAYMENT = "Fee Payment"
LEAVE_APPLY = "Leave Apply"
RESULT_PUBLISH = "Result Publish"
STUDENT_ABSENT = "Student Absent"
ADMISSION_ENQUIRY = "Admission Enquiry"

_PLACEHOLDER = re.compile(r"\{([a-z_][a-z0-9_]*)\}")

_TEMPLATE = text(
    "SELECT data->>'smsBody' AS body, data->>'sample' AS sample, data->>'dlt' AS dlt FROM module_records "
    "WHERE module = :m AND school_id = CAST(:s AS uuid) "
    "AND lower(trim(data->>'name')) = lower(:n) "
    "AND COALESCE(data->>'enabled', 'true') <> 'false' "
    "ORDER BY updated_at DESC LIMIT 1"
)
_SCHOOL = text("SELECT name FROM schools WHERE id = CAST(:s AS uuid)")


def fill(body: str, values: Mapping[str, object]) -> str:
    """``body`` with each ``{name}`` it has a value for replaced; others kept."""

    def one(m: re.Match) -> str:
        v = values.get(m.group(1))
        return m.group(0) if v is None else str(v)

    return _PLACEHOLDER.sub(one, body)


async def template_for(db: AsyncSession, school_id, event: str) -> tuple[str, str | None] | None:
    """(body, DLT id) of the school's enabled template for this event, or None."""
    if not school_id or event not in BY_NAME:
        return None
    try:
        async with db.begin_nested():
            row = (await db.execute(_TEMPLATE, {"m": MODULE, "s": str(school_id), "n": event.lower()})).first()
    except Exception:  # noqa: BLE001 - a lookup must never stop the SMS
        log.exception("system SMS template lookup failed (event=%s)", event)
        return None
    if row is None:
        return None
    body = (row.body or row.sample or "").strip()
    if not body:
        return None
    return body, ((row.dlt or "").strip() or None)


async def _school_name(db: AsyncSession, school_id) -> str | None:
    try:
        async with db.begin_nested():
            return (await db.execute(_SCHOOL, {"s": str(school_id)})).scalar()
    except Exception:  # noqa: BLE001
        log.exception("school name lookup failed")
        return None


async def sms_for_event(
    db: AsyncSession,
    school_id,
    event: str,
    *,
    values: Mapping[str, object] | None = None,
    fallback: str,
) -> tuple[str, str | None]:
    """The SMS this event sends: (text, DLT template id or None). Never raises."""
    found = await template_for(db, school_id, event)
    if found is None:
        return fallback, None
    body, dlt = found
    vals = {k: v for k, v in (values or {}).items() if v is not None and v != ""}
    if "{school_name}" in body and "school_name" not in vals:
        name = await _school_name(db, school_id)
        if name:
            vals["school_name"] = name
    return fill(body, vals), dlt


__all__ = [
    "ADMISSION_ENQUIRY", "BY_NAME", "EVENTS", "FEE_PAYMENT", "LEAVE_APPLY", "MODULE", "RESULT_PUBLISH",
    "STUDENT_ABSENT", "SystemEvent", "fill", "sms_for_event", "template_for",
]
