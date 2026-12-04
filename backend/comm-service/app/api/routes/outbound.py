"""Outbound communication — the principal's five send screens, for real.

Student / Employee / Student App / WhatsApp / Daily Diary all shipped as compose
boxes with a green toast and no request behind them. This is what Submit posts
to now. One send does three things:

1. **Resolves the audience** to login user_ids — a role, a class section, or the
   whole school. Resolution happens here and not in the browser: the page knows
   "Class 6 - A", the database knows who that is.
2. **Delivers it** as a notification per recipient, which is the bell every
   portal already reads. That is the delivery a local stack can actually make,
   and it is the one that survives the SMS gateway being down.
3. **Records it** in ``outbound_messages`` with what the outbound provider did.
   A school with no SMS account configured gets ``not_configured`` and a count
   of who was reached in-app — an honest answer, not a green tick.

The outbound leg (e-mail / SMS) goes to the addresses on the people's records
(``_contacts``) through ``skolar_common.channels``, which is a no-op until
``NOTIFY_CHANNELS`` and provider credentials are set. WhatsApp goes to the same
records' mobile numbers through ``skolar_common.whatsapp`` (Meta's WhatsApp
Cloud API, WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID); without those a
WhatsApp send is delivered in-app and recorded as ``not_configured`` with the
reason, never reported as sent (sheet round 10, BUG-50).
"""

from __future__ import annotations

import asyncio
import logging

import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ValidationError
from skolar_common import channels, whatsapp
from skolar_common.notify import members_of_school, notify_users, recipients_of_section
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require, require_roles
from app.api.serialize import orm_to_dict as _ser
from app.models import OutboundMessage
from app.schemas import OutboundMessageOut, OutboundSend

log = logging.getLogger("skolar.outbound")

router = APIRouter(prefix="/api/comm/outbound", tags=["outbound"])

# Sending is the principal's (and the platform admin's). It was COMM_ANNOUNCE,
# which every teacher holds, so any teacher could SMS, WhatsApp or e-mail the
# whole school, or every admission enquiry, from a console: the school's own
# gateway account paid for it and nothing recorded who sent it beyond this log.
# The screens that post here are all the principal's: the Communication pages
# (never opened to an employee: no office module covers them) and the enquiry
# list's "Message" (Admissions). An employee with the Admissions office grant
# gets no COMM_ANNOUNCE from it (skolar_common.module_access), so only a teacher
# holding that grant could use it before; now it is the principal's too.
_send = require_roles(Role.PRINCIPAL, Role.SUPERADMIN)
_read = require(Permission.COMM_READ)


async def _audit_send(db: AsyncSession, row: OutboundMessage, principal: Principal) -> None:
    """One audit entry per send, beside the send log: who sent what to how many.

    The send log is this module's own table and its rows can be read by every
    member of the school; the audit trail is where the school looks for who did
    what. Never raises (skolar_common.audit)."""
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action="outbound.send", entity_type="outbound_message", entity_id=row.id,
        summary=(f"{row.channel} to {row.audience_label or row.audience_type}: "
                 f"{row.recipient_count} recipient(s), {row.delivered_count} delivered "
                 f"({row.provider_status})"),
    )

# Same reasoning as the notice board's: a school's "employees" hold several
# membership roles and none of them is the literal string "staff", so targeting
# it reached nobody.
_EMPLOYEE_ROLES = ("staff", "teacher", "accountant", "hr", "principal")

# Which bell icon / route the recipient's portal should use for each channel.
# "notice" and "message" already have routes in every portal's topbar map.
_KIND = {
    "sms": "notice",
    "email": "notice",
    "app": "notice",
    "whatsapp": "notice",
    "diary": "diary",
}

# An ``event`` on a send names the row in Configuration > Enable/Disable Auto
# Notification that governs it. A send with no event is a person deciding to
# write to somebody and is never suppressed — only the automatic ones are
# switchable, which is what that screen is for.
_EVENT_SETTING = {
    "daily_diary": "Daily Diary Create Notification",
    "homework": "Homework Create Notification",
    "admission": "New Admission Notification",
    "fee_payment": "On Fee Payment Notification",
    "student_absent": "Student Absent Notification",
    "parent_login": "Parent Login Notification",
}


async def _event_allows(db: AsyncSession, school_id: str, event: str | None, channel: str) -> bool:
    """Whether this school still wants this automatic notification on this channel.

    Reads the ``notification-config`` document the Configuration screen saves.
    Unknown event, missing document or missing row all mean "on": a school that
    has never opened the screen must keep behaving exactly as it did.

    ``school_settings`` belongs to erp-service, but there is one Postgres and
    ``skolar_common.notify`` already reads ``memberships`` the same way.
    """
    name = _EVENT_SETTING.get(event or "")
    if not name:
        return True
    # The matrix has four columns — SMS, Email, App Notification, WhatsApp. A
    # diary lands on the app, so that is the column that governs it.
    column = "app" if channel == "diary" else channel
    try:
        row = (await db.execute(
            text("SELECT value FROM school_settings WHERE school_id = :sid AND key = 'notification-config' LIMIT 1"),
            {"sid": str(school_id)},
        )).first()
    except Exception:  # noqa: BLE001 — a missing config must never block a send
        log.exception("notification-config lookup failed")
        return True
    if row is None or not isinstance(row[0], dict):
        return True
    for entry in row[0].get("notifications") or []:
        if isinstance(entry, dict) and entry.get("name") == name:
            return bool(entry.get(column, True))
    return True


def _uuids(ids: list[str]) -> list[str]:
    out = []
    for i in ids:
        try:
            out.append(str(uuid.UUID(str(i))))
        except ValueError:
            raise ValidationError("A selected recipient is not a valid record")
    return out


async def _recipients(db: AsyncSession, school_id: str, body: OutboundSend) -> list[str]:
    """Login user_ids this send is addressed to.

    ``students`` and ``staff`` name records, not logins: the tenant session's RLS
    keeps them to this school, and a student brings their guardians along, the
    same as a section does.
    """
    if body.audience_type == "students":
        ids = _uuids(body.ids)
        rows = (await db.execute(text(
            "SELECT user_id FROM students WHERE id = ANY(CAST(:ids AS uuid[])) AND user_id IS NOT NULL "
            "UNION SELECT g.user_id FROM guardians g JOIN student_guardians sg ON sg.guardian_id = g.id "
            "WHERE sg.student_id = ANY(CAST(:ids AS uuid[])) AND g.user_id IS NOT NULL"
        ), {"ids": ids})).scalars()
        return list(dict.fromkeys(str(r) for r in rows if r))
    if body.audience_type == "staff":
        ids = _uuids(body.ids)
        rows = (await db.execute(text(
            "SELECT user_id FROM staff WHERE id = ANY(CAST(:ids AS uuid[])) AND user_id IS NOT NULL"
        ), {"ids": ids})).scalars()
        return list(dict.fromkeys(str(r) for r in rows if r))
    if body.audience_type == "section":
        return await recipients_of_section(db, body.audience_value)
    if body.audience_type == "role":
        role = (body.audience_value or "").strip()
        if role == "staff":
            seen: list[str] = []
            for r in _EMPLOYEE_ROLES:
                seen += await members_of_school(db, school_id, role=r)
            return list(dict.fromkeys(seen))
        return await members_of_school(db, school_id, role=role)
    return await members_of_school(db, school_id)


# Sign-in names minted for auto-created logins (erp-service student_logins.py /
# parent_logins.py). They are not mailboxes: mail sent to them bounces, which is
# why a class e-mail "sent" to students reached nobody (sheet round 9, BUG-42).
_LOGIN_ONLY_DOMAINS = ("@students.skolarbot.com", "@parents.skolarbot.com")

_STUDENT_CONTACTS = (
    "SELECT s.profile->>'email' AS email, COALESCE(NULLIF(s.profile->>'phone', ''), s.profile->>'contact') AS phone "
    "FROM students s WHERE {where}"
)
_GUARDIAN_CONTACTS = (
    "SELECT g.email, g.phone FROM guardians g JOIN student_guardians sg ON sg.guardian_id = g.id "
    "JOIN students s ON s.id = sg.student_id WHERE {where}"
)


def _real_email(v) -> str | None:
    e = str(v or "").strip()
    if "@" not in e or " " in e or e.lower().endswith(_LOGIN_ONLY_DOMAINS):
        return None
    return e


def _phone(v) -> str | None:
    digits = "".join(ch for ch in str(v or "") if ch.isdigit())
    return str(v).strip() if len(digits) >= 10 else None


async def _contacts(db: AsyncSession, body: OutboundSend, recipients: list[str]) -> list[tuple[str | None, str | None]]:
    """(e-mail, phone) of everyone this send is for, read from their records.

    E-mail and SMS used to go only to the address on a LOGIN. Most students and
    parents have no login (the bell needs one; a mailbox does not), and the
    logins the school creates in bulk carry a made-up sign-in address, so a
    class e-mail reached nobody even with a mail server connected (sheet round 9,
    BUG-42/44/51). The student's, parents' and employees' own records hold the
    real addresses; the logins' are added for anyone whose record has none.
    """
    queries: list[tuple[str, dict]] = []
    role = (body.audience_value or "").strip() if body.audience_type == "role" else None
    if body.audience_type in ("students", "section", "school") or role == "student":
        if body.audience_type == "students":
            where, params = "s.id = ANY(CAST(:ids AS uuid[]))", {"ids": _uuids(body.ids)}
        elif body.audience_type == "section":
            where, params = "s.section_id = CAST(:sec AS uuid)", {"sec": _uuids([body.audience_value or ""])[0]}
        else:
            where, params = "COALESCE(s.status, 'active') = 'active'", {}
        # A message to a student is a message home: the parents come along, as
        # they do for the bell on a section.
        queries += [(_STUDENT_CONTACTS.format(where=where), params), (_GUARDIAN_CONTACTS.format(where=where), params)]
    if role == "parent":
        queries.append(("SELECT email, phone FROM guardians", {}))
    if body.audience_type == "staff":
        queries.append(("SELECT email, phone FROM staff WHERE id = ANY(CAST(:ids AS uuid[]))", {"ids": _uuids(body.ids)}))
    if role == "staff" or body.audience_type == "school":
        queries.append(("SELECT email, phone FROM staff WHERE COALESCE(status, 'active') = 'active'", {}))
    if recipients:
        queries.append(("SELECT email, phone FROM users WHERE id = ANY(CAST(:uids AS uuid[]))", {"uids": recipients}))
    out: list[tuple[str | None, str | None]] = []
    for sql, params in queries:
        for r in (await db.execute(text(sql), params)).all():
            out.append((_real_email(r[0]), _phone(r[1])))
    return out


def _addresses(channel: str, contacts: list[tuple[str | None, str | None]]) -> list[str]:
    """The distinct e-mail addresses or phone numbers to send to: one copy each,
    so two siblings' shared parent gets the message once."""
    seen: dict[str, str] = {}
    for email, phone in contacts:
        v = email if channel == "email" else phone
        if not v:
            continue
        key = v.lower() if channel == "email" else "".join(ch for ch in v if ch.isdigit())[-10:]
        seen.setdefault(key, v)
    return list(seen.values())


def _deliver(channel: str, to: list[str], subject: str, message: str, dlt: str | None) -> int:
    """Send to each address; how many the provider accepted. Blocking (worker thread).

    An SMS carries only the message: it used to be prefixed with the subject
    ("Message from your school"), so it never matched its DLT template and the
    operator dropped it."""
    def one(addr: str) -> bool:
        if channel == "email":
            return channels.send_email(addr, subject, message)
        return channels.send_sms(addr, message, template_id=dlt)
    with ThreadPoolExecutor(max_workers=8) as pool:
        return sum(1 for ok in pool.map(one, to) if ok)


def _whatsapp_numbers(contacts: list[tuple[str | None, str | None]]) -> tuple[list[str], int]:
    """The distinct WhatsApp numbers (E.164 digits, 91XXXXXXXXXX for an Indian
    mobile) among these contacts, one copy each, and how many numbers on file
    could not be one."""
    seen: list[str] = []
    bad = 0
    for raw in _addresses("sms", contacts):
        n = whatsapp.normalise(raw)
        if not n:
            bad += 1
        elif n not in seen:
            seen.append(n)
    return seen, bad


def _deliver_whatsapp(to: list[str], message: str) -> tuple[int, list[str]]:
    """Send to each number; (accepted, WhatsApp's distinct refusal reasons). Blocking."""
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda n: whatsapp.send_message(n, message), to))
    errors: list[str] = []
    for ok, detail in results:
        if not ok and detail not in errors:
            errors.append(detail)
    return sum(1 for ok, _ in results if ok), errors


async def _dlt_id(db: AsyncSession, template: str | None) -> str | None:
    """The DLT id saved with this SMS template on Communication > Sms Template."""
    if not (template or "").strip():
        return None
    row = (await db.execute(text(
        "SELECT data->>'dlt' FROM module_records WHERE module = 'cfg-sms-template' "
        "AND lower(trim(data->>'name')) = lower(trim(:n)) LIMIT 1"
    ), {"n": template})).first()
    if row is None:
        return None
    return (row[0] or "").strip() or None


def _provider_outcome(
    channel: str, accepted: int, addresses: int, *, errors: list[str] | None = None, unusable: int = 0,
) -> tuple[str, str]:
    """What the outbound provider did, in words a principal can act on.

    ``addresses``: distinct e-mails / phones on file for the people picked.
    WhatsApp only: ``errors`` are WhatsApp's own refusal reasons, ``unusable``
    the numbers on file that are not a phone number WhatsApp can take."""
    if channel == "whatsapp":
        if not whatsapp.enabled():
            return ("not_configured",
                    "No WhatsApp Business provider is connected to this school, so the "
                    "message was delivered in the app only.")
        skipped = (f" {unusable} number{'' if unusable == 1 else 's'} on file "
                   f"{'is' if unusable == 1 else 'are'} not a valid mobile number." if unusable else "")
        if addresses == 0:
            return ("failed", f"Nobody picked has a mobile number on file, so nothing went out on WhatsApp.{skipped}")
        status_ = "sent" if accepted >= addresses else "partial" if accepted else "failed"
        why = f" WhatsApp said: {'; '.join(errors[:3])}." if errors else ""
        return (status_, f"{accepted} of {addresses} WhatsApp messages accepted by WhatsApp "
                         f"({addresses} mobile number{'' if addresses == 1 else 's'} on file).{why}{skipped}")
    if channel in ("email", "sms"):
        what = "e-mail address" if channel == "email" else "mobile number"
        on_file = f"{addresses} {what}{'' if addresses == 1 else 'es' if channel == 'email' else 's'} on file"
        enabled = channels.email_enabled() if channel == "email" else channels.sms_enabled()
        if not enabled:
            provider = ("No e-mail provider is set up on this server (NOTIFY_CHANNELS with SMTP or Microsoft Graph)"
                        if channel == "email" else
                        "No SMS gateway is set up on this server (NOTIFY_CHANNELS with SMS_API_URL)")
            return ("not_configured", f"{provider}, so nothing went out by {'e-mail' if channel == 'email' else 'SMS'} "
                                      f"({on_file}). It was delivered in the app only.")
        if addresses == 0:
            return ("failed", f"Nobody picked has a {what} on file, so nothing went out by "
                              f"{'e-mail' if channel == 'email' else 'SMS'}.")
        status_ = "sent" if accepted >= addresses else "partial" if accepted else "failed"
        noun = "e-mails" if channel == "email" else "messages"
        return (status_, f"{accepted} of {addresses} {noun} accepted by the provider ({on_file}).")
    # app / diary: in-app IS the channel, so a delivery is a send.
    return ("sent", "Delivered to the in-app notification feed.")


def refuse_unconfigured_channel(body: OutboundSend) -> None:
    """A send that asked for its channel (``require_channel``) is refused, with
    nothing delivered or logged, when this server cannot send on it: an e-mail
    with no mail provider is not an e-mail (sheet round 11, BUG-158)."""
    if not body.require_channel or body.channel not in ("email", "sms"):
        return
    if body.channel == "email" and not channels.email_enabled():
        raise ValidationError(
            "This e-mail was not sent: no e-mail provider is set up on this server. "
            "Ask your Skolar administrator to connect one (SMTP or Microsoft 365), then send it again."
        )
    if body.channel == "sms" and not channels.sms_enabled():
        raise ValidationError(
            "This SMS was not sent: no SMS gateway is set up on this server. "
            "Ask your Skolar administrator to connect your SMS provider, then send it again."
        )


@router.post("", response_model=OutboundMessageOut, status_code=status.HTTP_201_CREATED)
async def send_message(
    body: OutboundSend,
    principal: Principal = Depends(_send),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OutboundMessageOut:
    school_id = active_school_id(principal)
    refuse_unconfigured_channel(body)
    recipients = await _recipients(db, school_id, body)
    message = body.body.strip()
    title = (body.subject or "").strip() or (body.template or "").strip() or "Message from your school"

    # Configuration > Enable/Disable Auto Notification has the last word on an
    # automatic notification. Switched off, nothing is delivered and the log row
    # says which switch stopped it — a send that vanished with no explanation is
    # what makes a school distrust the whole module.
    allowed = await _event_allows(db, school_id, body.event, body.channel)
    if not allowed:
        delivered = 0
        provider_status = "suppressed"
        provider_detail = (
            f"'{_EVENT_SETTING.get(body.event or '', body.event)}' is switched off in "
            "Notification Configuration, so nothing was sent."
        )
    else:
        # The bell (and push) only: the channel picked is delivered below, once
        # per address. Left on, notify_users' own e-mail/SMS fan-out also mailed
        # and texted every login holder, so a WhatsApp or "Bell / App only" send
        # e-mailed and texted too, and an e-mail/SMS send reached login holders
        # twice (sheet round 10, BUG-50).
        delivered = await notify_users(
            db, school_id=school_id, user_ids=recipients, kind=_KIND.get(body.channel, "notice"),
            title=title, body=message[:280], exclude=principal.user_id, email_sms=False,
        )
        accepted = addresses = unusable = 0
        errors: list[str] = []
        if body.channel == "whatsapp" and whatsapp.enabled():
            # One copy per number, from the people's own records (as e-mail/SMS).
            numbers, unusable = _whatsapp_numbers(await _contacts(db, body, recipients))
            addresses = len(numbers)
            if numbers:
                accepted, errors = await asyncio.to_thread(_deliver_whatsapp, numbers, message)
        if body.channel in ("email", "sms"):
            # Only this channel: dispatch() sent an SMS with every e-mail (and the
            # reverse) once both were configured (sheet round 9, BUG-42).
            to = _addresses(body.channel, await _contacts(db, body, recipients))
            addresses = len(to)
            enabled = channels.email_enabled() if body.channel == "email" else channels.sms_enabled()
            if enabled and to:
                dlt = await _dlt_id(db, body.template) if body.channel == "sms" else None
                accepted = await asyncio.to_thread(_deliver, body.channel, to, title, message, dlt)
        provider_status, provider_detail = _provider_outcome(
            body.channel, accepted, addresses, errors=errors, unusable=unusable,
        )

    row = OutboundMessage(
        school_id=school_id,
        sent_by=principal.user_id,
        channel=body.channel,
        audience_type=body.audience_type,
        audience_value=body.audience_value,
        audience_label=body.audience_label or "",
        template=body.template,
        subject=body.subject,
        body=message,
        recipient_count=len(recipients),
        delivered_count=delivered,
        provider_status=provider_status,
        provider_detail=provider_detail,
    )
    db.add(row)
    # Serialised inside the transaction: the tenant session closes on commit, so
    # reading the row afterwards would fire a lazy load with no greenlet.
    await db.flush()
    await db.refresh(row)
    out = OutboundMessageOut.model_validate(_ser(row))
    await _audit_send(db, row, principal)
    return out


def school_tz() -> ZoneInfo:
    """The school's clock (SCHOOL_TIMEZONE, as the ERP's school_clock reads it).

    A day a principal picks is a day on the wall where the school is; the log is
    stored in UTC, so 00:30 on the 5th in India is still the 4th in UTC."""
    try:
        return ZoneInfo(os.getenv("SCHOOL_TIMEZONE") or "Asia/Kolkata")
    except Exception:  # noqa: BLE001 — a mistyped zone must not cost the log
        return ZoneInfo("Asia/Kolkata")


SEND_LOG_YEARS_BACK = 5


def send_log_earliest(today: date) -> date:
    """The earliest day the Recent sends filter takes (the screen's floor too)."""
    try:
        return today.replace(year=today.year - SEND_LOG_YEARS_BACK)
    except ValueError:  # 29 February, five years back, is the 28th
        return today.replace(year=today.year - SEND_LOG_YEARS_BACK, day=28)


def sent_between(date_from: date | None, date_to: date | None, today: date) -> tuple[datetime | None, datetime | None]:
    """The UTC instants bounding a From–To pick of whole days, both inclusive.

    The filter on the send screens' Recent sends (Principal BUG-355) refuses
    what cannot be meant rather than quietly showing nothing: a From after the
    To, a day that has not come yet, and a day more than SEND_LOG_YEARS_BACK
    years back (a year typed as 0202 reached back to Roman times)."""
    earliest = send_log_earliest(today)
    if date_from and date_from > today:
        raise ValidationError("The From date cannot be in the future.")
    if date_to and date_to > today:
        raise ValidationError("The To date cannot be in the future.")
    if date_from and date_from < earliest:
        raise ValidationError(f"The From date can be at most {SEND_LOG_YEARS_BACK} years back.")
    if date_to and date_to < earliest:
        raise ValidationError(f"The To date can be at most {SEND_LOG_YEARS_BACK} years back.")
    if date_from and date_to and date_from > date_to:
        raise ValidationError("The From date cannot be after the To date.")
    tz = school_tz()
    start = datetime.combine(date_from, time.min, tzinfo=tz).astimezone(UTC) if date_from else None
    end = (
        datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC) if date_to else None
    )
    return start, end


@router.get("", response_model=Page[OutboundMessageOut])
async def list_messages(
    channel: str | None = None,
    date_from: date | None = Query(default=None, alias="from"),
    date_to: date | None = Query(default=None, alias="to"),
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[OutboundMessageOut]:
    start, end = sent_between(date_from, date_to, datetime.now(school_tz()).date())
    base = select(OutboundMessage)
    if channel:
        base = base.where(OutboundMessage.channel == channel)
    if start is not None:
        base = base.where(OutboundMessage.created_at >= start)
    if end is not None:
        base = base.where(OutboundMessage.created_at < end)
    ordered = base.order_by(OutboundMessage.created_at.desc(), OutboundMessage.id.desc())
    rows = list((await db.execute(ordered.limit(pg.limit).offset(pg.offset))).scalars())
    total = len((await db.execute(base)).scalars().all())
    return Page.create(
        [OutboundMessageOut.model_validate(_ser(r)) for r in rows], total=total, params=pg
    )


def channel_state(channel: str) -> dict:
    """Whether this server can actually send on a channel, and as whom.

    The SMS and WhatsApp "balance" screens printed a subscription of 2,082 SMS and
    a sender id of EDDESK for every school. There is no credit ledger on this
    platform — messages go through the school's own gateway account — so what can
    honestly be shown is whether that gateway is connected and what went through it.
    """
    if channel == "sms":
        return {
            "configured": channels.sms_enabled(),
            "sender_id": (os.getenv("SMS_SENDER") or "SKOLAR") if channels.sms_enabled() else None,
            "provider": "SMS gateway" if channels.sms_enabled() else None,
        }
    if channel == "email":
        return {"configured": channels.email_enabled(), "sender_id": None,
                "provider": "E-mail" if channels.email_enabled() else None}
    if channel == "whatsapp":
        on = whatsapp.enabled()
        tpl = whatsapp.message_template() if on else None
        return {
            "configured": on,
            "sender_id": None,
            "provider": "WhatsApp Cloud API" if on else None,
            # What a written message goes out as: an approved template (its one
            # body parameter is the text) or a plain text message.
            "message_mode": ("template" if tpl else "text") if on else None,
            "template_name": tpl[0] if tpl else None,
        }
    return {"configured": False, "sender_id": None, "provider": None}


@router.get("/usage")
async def channel_usage(
    channel: str = Query(..., pattern="^(sms|whatsapp|email|app)$"),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """What this school has sent on one channel: all time and this month."""
    month_start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    async def totals(since=None) -> dict:
        stmt = select(
            func.count(),
            func.coalesce(func.sum(OutboundMessage.recipient_count), 0),
            func.coalesce(func.sum(OutboundMessage.delivered_count), 0),
        ).where(OutboundMessage.channel == channel)
        if since is not None:
            stmt = stmt.where(OutboundMessage.created_at >= since)
        n, recipients, delivered = (await db.execute(stmt)).one()
        return {"messages": int(n), "recipients": int(recipients), "delivered": int(delivered)}

    by_status = {
        k: int(v) for k, v in (await db.execute(
            select(OutboundMessage.provider_status, func.count())
            .where(OutboundMessage.channel == channel)
            .group_by(OutboundMessage.provider_status)
        )).all()
    }
    return {
        "channel": channel,
        **channel_state(channel),
        "all_time": await totals(),
        "this_month": await totals(month_start),
        "by_status": by_status,
    }



# --------------------------------------------------------------------------- prospects

class ProspectSend(BaseModel):
    """A message to families who have enquired but are not users yet, so it goes to the
    phone number or e-mail on the enquiry rather than to a login. ``{child}``,
    ``{parent}``, ``{class}`` and ``{school}`` are filled in per family."""

    application_ids: list[str] = Field(min_length=1, max_length=2000)
    channel: str = Field(pattern=r"^(sms|email)$")
    subject: str | None = Field(default=None, max_length=200)
    body: str = Field(min_length=1, max_length=2000)
    # Move enquiries still at "New" to "Contacted" once they have been written to.
    mark_contacted: bool = True


def _fill(template: str, row, school: str) -> str:
    return (template.replace("{child}", row.applicant_name or "your child")
            .replace("{parent}", row.parent_name or "Parent")
            .replace("{class}", row.class_applied or "the class applied for")
            .replace("{school}", school))


@router.post("/prospects", response_model=OutboundMessageOut, status_code=status.HTTP_201_CREATED)
async def send_to_prospects(
    body: ProspectSend,
    principal: Principal = Depends(_send),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OutboundMessageOut:
    school_id = active_school_id(principal)
    if not body.body.strip():
        raise ValidationError("Write the message first")
    rows = (await db.execute(text(
        "SELECT id::text, applicant_name, parent_name, class_applied, phone, email, extra "
        "FROM admission_applications WHERE id = ANY(CAST(:ids AS uuid[]))"
    ), {"ids": list(dict.fromkeys(body.application_ids))})).all()
    school = (await db.execute(text("SELECT name FROM schools WHERE id = CAST(:s AS uuid)"), {"s": school_id})).scalar_one_or_none() or "the school"
    reachable = [r for r in rows if (r.phone if body.channel == "sms" else r.email)]
    enabled = channels.sms_enabled() if body.channel == "sms" else channels.email_enabled()
    subject = (body.subject or "").strip() or f"From {school}"
    sent = 0
    if enabled:
        for r in reachable:
            text_ = _fill(body.body.strip(), r, school)
            ok = await asyncio.to_thread(channels.send_sms, r.phone, text_) if body.channel == "sms" else \
                await asyncio.to_thread(channels.send_email, r.email, _fill(subject, r, school), text_)
            sent += 1 if ok else 0
    if not enabled:
        status_, detail = "not_configured", (
            f"No {'SMS gateway' if body.channel == 'sms' else 'e-mail provider'} is configured "
            f"({'NOTIFY_CHANNELS / SMS_API_URL' if body.channel == 'sms' else 'NOTIFY_CHANNELS / SMTP'}), so nothing was sent.")
    else:
        status_ = "sent" if sent == len(reachable) and sent else "partial" if sent else "failed"
        detail = f"{sent} of {len(reachable)} {'messages' if body.channel == 'sms' else 'e-mails'} accepted."
    skipped = len(rows) - len(reachable)
    if skipped:
        detail += f" {skipped} enquir{'y has' if skipped == 1 else 'ies have'} no {'phone number' if body.channel == 'sms' else 'e-mail'}."
    # Written to: enquiries still at "new" move on to "contacted".
    if body.mark_contacted and sent:
        await db.execute(text(
            "UPDATE admission_applications SET extra = jsonb_set(COALESCE(extra, '{}'::jsonb), '{follow,status}', '\"contacted\"', true), "
            "updated_at = now() WHERE id = ANY(CAST(:ids AS uuid[])) AND COALESCE(extra->'follow'->>'status', 'new') = 'new' "
            "AND extra ? 'follow'"
        ), {"ids": [r.id for r in reachable]})
        await db.execute(text(
            "UPDATE admission_applications SET extra = COALESCE(extra, '{}'::jsonb) || jsonb_build_object('follow', jsonb_build_object('status', 'contacted')), "
            "updated_at = now() WHERE id = ANY(CAST(:ids AS uuid[])) AND NOT (COALESCE(extra, '{}'::jsonb) ? 'follow')"
        ), {"ids": [r.id for r in reachable]})
    row = OutboundMessage(
        school_id=school_id, sent_by=principal.user_id, channel=body.channel, audience_type="prospects",
        audience_value=None, audience_label=f"{len(rows)} admission enquir{'y' if len(rows) == 1 else 'ies'}",
        template=None, subject=body.subject, body=body.body.strip(), recipient_count=len(rows),
        delivered_count=sent, provider_status=status_, provider_detail=detail,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    out = OutboundMessageOut.model_validate(_ser(row))
    await _audit_send(db, row, principal)
    return out
