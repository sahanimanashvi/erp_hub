"""Telling a class about its online class: scheduled, reminder, live now, cancelled.

Every student of the section and their guardians are told, in the app (the
bell, and push where the install has it) and on WhatsApp where it is connected.
E-mail and SMS are deliberately not used for these.

WhatsApp goes by phone number, not login, so a guardian who never signed in
still gets it: guardians' own numbers, and a student's number from their record.
Students and parents get their own portal's link.

Each send is logged on the class (``notices``) with what each channel did, so
the teacher sees "told 32 families on WhatsApp" — or why not — rather than
wondering.
"""

from __future__ import annotations

import logging
import os
from datetime import UTC, datetime

from skolar_common import whatsapp
from skolar_common.notify import notify_users, recipients_of_section
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import OnlineClass
from app.settings import get_settings

log = logging.getLogger("skolar.class_notices")

# The WhatsApp templates, one per notice. Each takes the same four body
# parameters, in order: {{1}} the class, {{2}} class & section, {{3}} when,
# {{4}} the link. docs/live-classroom.md has the wording to register.
TEMPLATES = {
    "scheduled": "class_scheduled",
    "rescheduled": "class_scheduled",
    "reminder": "class_reminder",
    "live": "class_live",
    "cancelled": "class_cancelled",
}


def portal_url(kind: str) -> str:
    """The student or parent portal's address, for the link in a message."""
    s = get_settings()
    explicit = {
        "student": s.student_portal_url,
        "parent": s.parent_portal_url,
        "teacher": s.teacher_portal_url,
    }.get(kind)
    if explicit:
        return explicit.rstrip("/")
    domain = s.portal_domain or os.getenv("PORTAL_DOMAIN") or "skolarbot.com"
    # Every portal is a path of the one frontend on the domain itself.
    path = {"student": "student", "parent": "parent", "teacher": "staff"}[kind]
    return f"https://{domain}/{path}"


def class_link(kind: str, class_id) -> str:
    return f"{portal_url(kind)}/live-classes/{class_id}"


def _label(row: OnlineClass) -> str:
    return " - ".join(p for p in (row.subject_name, row.title) if p) or "Online class"


def _where(row: OnlineClass) -> str:
    return " ".join(p for p in (row.class_name, row.section_name) if p) or "your class"


def _when(row: OnlineClass) -> str:
    return f"{row.class_date:%a %d %b}, {row.start_time:%I:%M %p}".replace(" 0", " ")


def wording(kind: str, row: OnlineClass, minutes: int = 0) -> tuple[str, str, str]:
    """(bell title, bell body, the {{3}} 'when' for WhatsApp) for one notice."""
    label, where, when = _label(row), _where(row), _when(row)
    by = f" with {row.teacher_name}" if row.teacher_name else ""
    if kind == "live":
        return (f"Live now: {label}", f"{where}{by}. Tap to join the class.", "now")
    if kind == "reminder":
        return (
            f"Starts in {minutes} min: {label}",
            f"{where}{by} at {row.start_time:%I:%M %p}.",
            f"in {minutes} minutes",
        )
    if kind == "cancelled":
        return (
            f"Cancelled: {label}",
            f"The online class for {where} on {when} is cancelled.",
            when,
        )
    if kind == "rescheduled":
        return (f"Moved: {label}", f"The online class for {where}{by} is now on {when}.", when)
    return (f"Online class: {label}", f"{where}{by} on {when}. Join from Live Classes.", when)


async def _phones(db: AsyncSession, section_id) -> tuple[list[str], list[str]]:
    """(student numbers, guardian numbers) for a section's active students."""
    students = (
        await db.execute(
            text(
                "SELECT coalesce(nullif(s.profile->>'whatsapp', ''), "
                "nullif(s.profile->>'phone', ''), "
                "nullif(s.profile->>'contact_number', ''), u.phone) AS phone "
                "FROM students s LEFT JOIN users u ON u.id = s.user_id "
                "WHERE s.section_id = :sec AND s.status = 'active'"
            ),
            {"sec": str(section_id)},
        )
    ).all()
    guardians = (
        await db.execute(
            text(
                "SELECT DISTINCT coalesce(nullif(g.phone, ''), u.phone) AS phone "
                "FROM guardians g JOIN student_guardians sg ON sg.guardian_id = g.id "
                "JOIN students s ON s.id = sg.student_id LEFT JOIN users u ON u.id = g.user_id "
                "WHERE s.section_id = :sec AND s.status = 'active'"
            ),
            {"sec": str(section_id)},
        )
    ).all()
    return [r.phone for r in students if r.phone], [r.phone for r in guardians if r.phone]


async def send(
    db: AsyncSession, row: OnlineClass, kind: str, *, minutes: int = 0, exclude=None
) -> dict:
    """Tell the class; returns (and logs on the row) what each channel did. Never raises."""
    entry: dict = {"kind": kind, "at": datetime.now(UTC).isoformat(), "app": 0, "whatsapp": None}
    if row.section_id is None:
        entry["note"] = "No section on this class, so there was nobody to tell."
        row.notices = [*(row.notices or []), entry]
        return entry
    title, body, when = wording(kind, row, minutes)
    try:
        users = await recipients_of_section(db, row.section_id)
        entry["app"] = await notify_users(
            db,
            school_id=row.school_id,
            user_ids=users,
            kind="online_class",
            title=title,
            body=body,
            reference_id=row.id,
            exclude=exclude,
            email_sms=False,
        )
    except Exception:  # noqa: BLE001 — telling people must never break the class
        log.exception("online class app notice failed (%s)", row.id)

    if whatsapp.enabled():
        try:
            student_phones, guardian_phones = await _phones(db, row.section_id)
            template = whatsapp.template_name(TEMPLATES[kind], TEMPLATES[kind])
            base = [_label(row), _where(row), when]
            a = await whatsapp.send_many(
                student_phones, template, [*base, class_link("student", row.id)]
            )
            b = await whatsapp.send_many(
                guardian_phones, template, [*base, class_link("parent", row.id)]
            )
            entry["whatsapp"] = {
                "sent": a.sent + b.sent,
                "failed": a.failed + b.failed,
                "no_number": a.skipped + b.skipped,
                "errors": list(dict.fromkeys(a.errors + b.errors))[:3],
            }
        except Exception:  # noqa: BLE001
            log.exception("online class WhatsApp notice failed (%s)", row.id)
            entry["whatsapp"] = {"sent": 0, "failed": 0, "errors": ["WhatsApp send failed."]}
    else:
        entry["whatsapp"] = {
            "sent": 0,
            "failed": 0,
            "errors": [],
            "note": "WhatsApp is not connected on this server.",
        }
    row.notices = [*(row.notices or []), entry][-20:]
    return entry


__all__ = ["TEMPLATES", "class_link", "portal_url", "send", "wording"]
