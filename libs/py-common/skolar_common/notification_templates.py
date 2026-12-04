"""The school's own wording for the notifications it sends (master spec §31).

Setup → Notification Templates lets a school reword every event it notifies on —
a fee reminder, an absence, a published result, a holiday. Twelve events are
offered there. Exactly one of them, the fee reminder, was read by anything: the
other eleven were the thing §1 forbids outright, "configurable but hard-coded
elsewhere". A school reworded its absence alert, saved it, and parents kept
getting the sentence a developer had written.

This is the missing half. One resolver, shared, so every sender asks the same
question and a school's wording reaches all of them:

    subject, body = await render_event(
        db, "absent_alert",
        fallback_subject=f"{name} was marked absent",
        fallback_body="…",
        values={"student_name": name, "date": "09 Apr 2026"},
    )

Three rules it keeps, each because the alternative has a cost:

* **A missing or archived template falls back silently.** A school that has not
  reworded an event still gets the notification, worded by us. Refusing to send
  because nobody wrote a template would be worse than the default sentence.
* **An unknown placeholder is left as written.** A school that typed
  ``{studnet_name}`` sees it in the preview and in the message, which is how they
  find out. Blanking it would hide the typo and read as our bug.
* **Nothing raises.** A malformed settings document, a missing row, a database
  hiccup — the sender proceeds with its own wording. Notification fan-out must
  never break the thing that triggered it, which is already the rule in
  ``notify``.
* **A field that would arrive broken is not sent.** A placeholder dropped inside
  a word ("Ple{school_name}ase pay", which reaches a parent as "PleFaltu Public
  Schoolase pay") or a brace left open is not a typo the reader can see past: that
  subject or body falls back to our wording until the school mends it (Principal
  BUG-324). The settings API refuses such wording on save; this covers what was
  saved before it did, and the Notification Templates screen flags it.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.notification_templates")

# The settings key Setup → Notification Templates writes.
SETTINGS_KEY = "notification_templates"


@dataclass(frozen=True)
class Event:
    """One notifiable event: our key, and the name the settings screen shows."""

    key: str
    label: str
    # The placeholders this event can fill in, for the screen's help text.
    variables: tuple[str, ...]


# Keyed by the name Setup → Notification Templates uses, because that screen is
# what a school has already filled in. A rename there needs a matching entry
# here, and ``_matches`` compares loosely so spacing and case cannot break it.
EVENTS: tuple[Event, ...] = (
    Event("new_admission", "New Admission",
          ("student_name", "class_name", "admission_no", "school_name")),
    Event("fee_due_reminder", "Fee Due Reminder",
          ("student_name", "amount_due", "due_date", "school_name", "invoice_no")),
    Event("fee_received", "Fee Received",
          ("student_name", "amount_paid", "receipt_no", "balance", "school_name")),
    Event("absent_alert", "Absent Alert",
          ("student_name", "date", "class_name", "school_name")),
    Event("exam_result_published", "Exam Result Published",
          ("student_name", "exam_name", "class_name", "school_name")),
    Event("homework_assigned", "Homework Assigned",
          ("student_name", "task_title", "subject_name", "due_date", "class_name")),
    Event("ptm_reminder", "PTM Reminder",
          ("student_name", "date", "time", "teacher_name", "school_name")),
    Event("birthday_wish", "Birthday Wish", ("student_name", "school_name")),
    Event("holiday_notice", "Holiday Notice",
          ("holiday_name", "date", "school_name")),
)

_BY_KEY = {e.key: e for e in EVENTS}
_PLACEHOLDER = re.compile(r"\{([a-z_][a-z0-9_]*)\}")


def _normalise(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (name or "").lower())


def _matches(configured_name: str, event: Event) -> bool:
    """Whether a row in the school's document is this event.

    Compared without spacing or case, so "Fee Due Reminder", "fee due reminder"
    and "FeeDueReminder" are the same row — a school editing a label should not
    silently disconnect it from the sender.
    """
    target = _normalise(configured_name)
    return target in {_normalise(event.label), _normalise(event.key)}


def _word_char(c: str) -> bool:
    """A letter, digit or vowel sign in any script, so "पे{x}" counts as glued too."""
    return bool(c) and unicodedata.category(c)[0] in ("L", "N", "M")


def broken(template: str) -> bool:
    """Whether a school's subject or body would reach the reader as broken text:
    a placeholder set inside a word ("Ple{school_name}ase"), or a ``{`` or ``}``
    left unpaired (Principal BUG-324). The same rule erp-service's
    ``setting_rules.template_problem`` applies when the wording is saved."""
    t = template or ""
    if "{" in _PLACEHOLDER.sub("", t) or "}" in _PLACEHOLDER.sub("", t):
        return True
    for m in _PLACEHOLDER.finditer(t):
        before = t[m.start() - 1] if m.start() else ""
        after = t[m.end()] if m.end() < len(t) else ""
        if _word_char(before) or _word_char(after):
            return True
    return False


def render(template: str, values: dict[str, object]) -> str:
    """Substitute ``{placeholder}``. Unknown placeholders are left as written."""
    def one(match: re.Match) -> str:
        key = match.group(1)
        return match.group(0) if key not in values else str(values[key] if values[key] is not None else "")

    return _PLACEHOLDER.sub(one, template or "")


_DOCUMENT = text(f"SELECT value FROM school_settings WHERE key = '{SETTINGS_KEY}' LIMIT 1")  # noqa: S608 — a module constant, not input
_SCHOOL_DOCUMENT = text(
    f"SELECT value FROM school_settings WHERE key = '{SETTINGS_KEY}' "  # noqa: S608 — a module constant, not input
    "AND school_id = CAST(:sid AS uuid) LIMIT 1"
)


async def load_document(db: AsyncSession, *, school_id=None) -> dict:
    """The school's notification-template document, or {}.

    Pass ``school_id`` whenever it is known. Without it the read relies on RLS
    alone to mean "this school", and a sender on an RLS-bypassing session (the
    Razorpay webhook credits payments in one, payment-service ``system_session``)
    got whichever school's document came first: a family was told of their
    payment in another school's wording.
    Never raises: a sender must not fail because a settings row is missing.
    """
    try:
        if school_id:
            row = (await db.execute(_SCHOOL_DOCUMENT, {"sid": str(school_id)})).first()
        else:
            row = (await db.execute(_DOCUMENT)).first()
    except Exception as exc:  # noqa: BLE001 — wording must never break a send
        log.warning("notification templates unreadable: %s", exc)
        return {}
    value = (row.value if row else None) or {}
    return value if isinstance(value, dict) else {}


def find(document: dict, event_key: str) -> dict | None:
    """The school's configured row for one event, if it has one and it is live.

    An archived template is treated as absent: a school archived it to stop using
    its wording, not to stop the notification.
    """
    event = _BY_KEY.get(event_key)
    if event is None:
        return None
    for row in document.get("events") or []:
        if not isinstance(row, dict) or not _matches(str(row.get("name") or ""), event):
            continue
        if str(row.get("status", "Active")).strip().lower() == "archived":
            return None
        return row
    return None


def wording(row: dict | None, *, fallback_subject: str, fallback_body: str) -> tuple[str, str]:
    """(subject, body) from a configured row, falling back field by field.

    Field by field on purpose: a school that reworded the subject and left the
    body empty gets its subject and our body, rather than losing both. A field
    that would arrive broken (``broken``) falls back the same way (BUG-324).
    """
    if not row:
        return fallback_subject, fallback_body
    subject = str(row.get("subject") or "").strip()
    # The screen keeps a body per channel. In-app and push read the same text, so
    # whichever the school filled in is used, longest-form first.
    body = (
        str(row.get("emailBody") or "").strip()
        or str(row.get("smsBody") or "").strip()
        or str(row.get("pushBody") or "").strip()
    )
    if broken(subject) or broken(body):
        log.warning("notification template %r has a broken placeholder; built-in wording used",
                    row.get("name") or row.get("key"))
    subject = subject if subject and not broken(subject) else fallback_subject
    body = body if body and not broken(body) else fallback_body
    return subject, body


async def render_event(
    db: AsyncSession,
    event_key: str,
    *,
    fallback_subject: str,
    fallback_body: str,
    values: dict[str, object] | None = None,
    school_id=None,
) -> tuple[str, str]:
    """The subject and body to send for one event, worded by the school if it has.

    The one call a sender makes. Falls back to the caller's own wording whenever
    the school has not configured this event, has archived it, or the document
    cannot be read. ``school_id``: the school sending it (see ``load_document``).
    """
    row = find(await load_document(db, school_id=school_id), event_key)
    subject, body = wording(row, fallback_subject=fallback_subject, fallback_body=fallback_body)
    values = values or {}
    return render(subject, values), render(body, values)


def event_keys() -> tuple[str, ...]:
    return tuple(e.key for e in EVENTS)


__all__ = [
    "EVENTS", "SETTINGS_KEY", "Event", "broken", "event_keys", "find", "load_document",
    "render", "render_event", "wording",
]
