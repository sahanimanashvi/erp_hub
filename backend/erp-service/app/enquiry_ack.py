"""A welcome message to a family the moment their admission enquiry is recorded
(Principal BUG-53).

Off unless the school turns it on: Admission Settings saves
``admission_settings.enquiry_ack = true``. Then every new enquiry, typed in by
the office or sent through the school's public form, is acknowledged once, on
the first channel that works for the family:

  * WhatsApp, when this server has WhatsApp configured: the approved template
    ``enquiry_acknowledgement`` (rename with WHATSAPP_TEMPLATE_ENQUIRY_ACK), with
    the parent's name, the child's name, the class and the school's name;
  * SMS, when an SMS gateway is configured, worded by the school's System SMS
    Template "Admission Enquiry" (and carrying its DLT id) when it has one;
  * e-mail, when the family gave an address and e-mail is configured.

The family's preferred contact, when the office recorded one, goes first. Sent
after the response (a slow gateway never holds up the enquiry) and best-effort:
a failure is logged and nothing else changes.

Because the public form needs no sign-in, sending is gated (``gate``): one
message per phone and per e-mail per school per 24 hours, and at most
PER_SCHOOL_DAILY_CAP a day per school.
"""

from __future__ import annotations

import logging

from skolar_common import channels, system_sms, whatsapp
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.enquiry_ack")

TEMPLATE_KEY = "enquiry_ack"
TEMPLATE_DEFAULT = "enquiry_acknowledgement"


async def is_on(db: AsyncSession, school_id: str) -> bool:
    """Whether the school asked for enquiries to be acknowledged. Named by school,
    so it also works on the public form's session, which bypasses RLS."""
    value = (await db.execute(
        text("SELECT value FROM school_settings WHERE school_id = CAST(:s AS uuid) AND key = 'admission_settings'"),
        {"s": str(school_id)},
    )).scalar()
    return bool(isinstance(value, dict) and value.get("enquiry_ack") is True)


async def school_name(db: AsyncSession, school_id: str) -> str:
    name = (await db.execute(text("SELECT name FROM schools WHERE id = CAST(:s AS uuid)"), {"s": str(school_id)})).scalar()
    return str(name or "the school")


PER_SCHOOL_DAILY_CAP = 200
_DAY = 24 * 3600


def _norm_phone(p: str | None) -> str:
    digits = "".join(ch for ch in (p or "") if ch.isdigit())
    return digits[-10:]


async def gate(redis, school_id: str, *, phone: str | None, email: str | None) -> tuple[str | None, str | None]:
    """What may still be messaged, as (phone, email); either None when spent.

    The public form has no sign-in, so whoever fills it in chooses the number
    and address a message goes to, and every message costs the school. So:
    at most one acknowledgement per phone and one per e-mail address per school
    in 24 hours, and at most PER_SCHOOL_DAILY_CAP a day per school (logged when
    reached). With no Redis the gate holds everything back rather than send
    without a limit.
    """
    if redis is None:
        log.warning("enquiry acknowledgement skipped: no rate-limit store")
        return None, None
    try:
        day_key = f"ack:{school_id}:day"
        sent_today = int(await redis.get(day_key) or 0)
        if sent_today >= PER_SCHOOL_DAILY_CAP:
            log.warning("enquiry acknowledgement capped for school %s (%s today)", school_id, sent_today)
            return None, None
        ok_phone = ok_email = None
        p = _norm_phone(phone)
        if len(p) == 10 and await redis.set(f"ack:{school_id}:p:{p}", "1", nx=True, ex=_DAY):
            ok_phone = phone
        e = (email or "").strip().lower()
        if e and await redis.set(f"ack:{school_id}:e:{e}", "1", nx=True, ex=_DAY):
            ok_email = email
        if ok_phone or ok_email:
            n = await redis.incr(day_key)
            if await redis.ttl(day_key) < 0:
                await redis.expire(day_key, _DAY)
            if n > PER_SCHOOL_DAILY_CAP:
                log.warning("enquiry acknowledgement capped for school %s", school_id)
                return None, None
        return ok_phone, ok_email
    except Exception:  # noqa: BLE001 - a store outage sends nothing rather than without limits
        log.exception("enquiry acknowledgement gate unavailable")
        return None, None


def message(*, school: str, parent: str | None, child: str, class_applied: str | None) -> str:
    who = f"Dear {parent.strip()}, t" if parent and parent.strip() else "T"
    cls = f" for {class_applied}" if class_applied else ""
    return (f"{who}hank you for your admission enquiry at {school}. We have recorded {child}'s enquiry{cls}. "
            f"Our admissions team will contact you shortly.")


async def sms_message(db: AsyncSession, school_id: str, *, school: str, parent: str | None, child: str,
                      class_applied: str | None) -> tuple[str, str | None] | None:
    """The SMS for this enquiry from Setup > System SMS Template "Admission
    Enquiry": (text, DLT id), or None to send ``message`` as before (no template,
    or no SMS gateway, so nothing is looked up). Read before the commit closes
    the session; never raises."""
    if not channels.sms_enabled():
        return None
    fallback = message(school=school, parent=parent, child=child, class_applied=class_applied)
    text_, dlt = await system_sms.sms_for_event(
        db, school_id, system_sms.ADMISSION_ENQUIRY, fallback=fallback,
        values={"parent_name": parent or "Parent", "student_name": child,
                "class_name": class_applied or "", "school_name": school},
    )
    return None if dlt is None and text_ == fallback else (text_, dlt)


def order(contact_mode: str | None) -> list[str]:
    """The channels to try, the family's preference first."""
    if contact_mode == "whatsapp":
        return ["whatsapp", "sms", "email"]
    if contact_mode == "sms":
        return ["sms", "whatsapp", "email"]
    if contact_mode == "email":
        return ["email", "whatsapp", "sms"]
    return ["whatsapp", "sms", "email"]


def send(*, school: str, parent: str | None, child: str, class_applied: str | None,
         phone: str | None, email: str | None, contact_mode: str | None,
         sms: tuple[str, str | None] | None = None) -> str | None:
    """Send one acknowledgement; the channel it went on, or None. Blocking, never raises.

    ``sms``: the school's System SMS Template text and DLT id (``sms_message``)."""
    body = message(school=school, parent=parent, child=child, class_applied=class_applied)
    for ch in order(contact_mode):
        try:
            if ch == "whatsapp" and phone and whatsapp.enabled():
                ok, _ = whatsapp.send_template(
                    phone, whatsapp.template_name(TEMPLATE_KEY, TEMPLATE_DEFAULT),
                    [parent or "Parent", child, class_applied or "-", school],
                )
            elif ch == "sms" and phone and channels.sms_enabled():
                ok = channels.send_sms(phone, sms[0], template_id=sms[1]) if sms else channels.send_sms(phone, body)
            elif ch == "email" and email and channels.email_enabled():
                ok = channels.send_email(email, f"Your admission enquiry at {school}", body)
            else:
                continue
        except Exception:  # noqa: BLE001 - one channel failing tries the next
            log.exception("enquiry acknowledgement on %s failed", ch)
            ok = False
        if ok:
            return ch
    log.info("enquiry acknowledgement not sent: no channel reached the family")
    return None
