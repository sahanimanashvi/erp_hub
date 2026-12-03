"""Outbound notification channels seam — email + SMS.

Mirrors the storage and payment seams: **flow now, credentials later**. The
in-app bell (``notify.notify_users``) always works with zero configuration. This
module adds an OPTIONAL outbound layer — email and/or SMS — selected by env and
defaulting to a no-op that only logs. Existing behaviour is 100% unchanged until
you set ``NOTIFY_CHANNELS``; when unset, ``dispatch`` does no work and no extra
queries run.

Design contract (same as storage.py):
* never raises — a channel hiccup must never break the thing that triggered the
  notification; every send logs-and-swallows and returns a bool.
* stdlib only — email via ``smtplib``, SMS via ``urllib`` HTTP POST. No new deps.
* blocking IO — SMTP/HTTP are blocking, so ``dispatch`` runs each send in a
  worker thread and gathers them; callers ``await`` it from async handlers.

Enable later (provide these, then set NOTIFY_CHANNELS):

    NOTIFY_CHANNELS=email,sms          # comma list; empty/unset = in-app only

    # Email (SMTP — e.g. Gmail app-password, SES SMTP, Mailgun SMTP):
    SMTP_HOST=smtp.example.com
    SMTP_PORT=587
    SMTP_USER=<user>
    SMTP_PASSWORD=<password>
    SMTP_FROM=Skolar <no-reply@skolarbot.com>
    SMTP_TLS=true                      # STARTTLS (587). Set false for plain/SSL.

    # SMS (generic JSON HTTP provider — e.g. MSG91, Fast2SMS, a Twilio proxy):
    SMS_API_URL=https://api.msg91.com/api/v5/flow/
    SMS_API_KEY=<key>                  # sent as `authkey` header + `api_key` body
    SMS_SENDER=SKOLAR                  # optional sender/DLT id
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import smtplib
import urllib.request
from collections.abc import Collection
from email.message import EmailMessage

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.channels")


def channels() -> set[str]:
    """The set of enabled outbound channels, parsed from ``NOTIFY_CHANNELS``."""
    raw = (os.getenv("NOTIFY_CHANNELS") or "").strip().lower()
    return {c.strip() for c in raw.split(",") if c.strip()}


def email_enabled() -> bool:
    """Email is on when the channel is listed AND a transport is configured —
    either Graph (preferred: HTTPS, so the blocked SMTP ports don't apply) or SMTP."""
    from skolar_common import graph_mail

    return "email" in channels() and (graph_mail.enabled() or bool(os.getenv("SMTP_HOST")))


def push_enabled() -> bool:
    """Push is on only when the channel is listed AND FCM is actually
    configured — listing it without credentials would silently do nothing."""
    from skolar_common import push

    return "push" in channels() and push.enabled()


def sms_enabled() -> bool:
    return "sms" in channels() and bool(os.getenv("SMS_API_URL"))


def any_enabled() -> bool:
    """True when at least one outbound channel is configured — the cheap guard
    callers check before doing any contact-lookup work."""
    return email_enabled() or sms_enabled()


def send_email(to: str, subject: str, body: str) -> bool:
    """Send one plain-text email. Best-effort; returns success. Blocking.

    Prefers Microsoft Graph when configured — it sends over HTTPS/443, avoiding
    the blocked outbound SMTP ports — and falls back to SMTP otherwise.
    """
    if not email_enabled() or not to:
        return False
    from skolar_common import graph_mail

    if graph_mail.enabled():
        if graph_mail.send(to, subject, body):
            return True
        # Fall through to SMTP only if it is actually configured, so a Graph
        # outage degrades instead of hard-failing. graph_mail already logged why.
        if not os.getenv("SMTP_HOST"):
            return False
    try:
        msg = EmailMessage()
        msg["From"] = os.getenv("SMTP_FROM") or os.getenv("SMTP_USER") or "no-reply@skolarbot.com"
        msg["To"] = to
        msg["Subject"] = subject
        msg.set_content(body or subject)
        host = os.environ["SMTP_HOST"]
        port = int(os.getenv("SMTP_PORT") or 587)
        use_tls = (os.getenv("SMTP_TLS") or "true").strip().lower() not in ("false", "0", "no")
        with smtplib.SMTP(host, port, timeout=10) as s:
            if use_tls:
                s.starttls()
            user, pw = os.getenv("SMTP_USER"), os.getenv("SMTP_PASSWORD")
            if user and pw:
                s.login(user, pw)
            s.send_message(msg)
        return True
    except Exception:  # noqa: BLE001 — a channel must never break the trigger
        log.exception("email send failed (to=%s)", to)
        return False


def send_sms(to_phone: str, body: str, template_id: str | None = None) -> bool:
    """POST one SMS to a generic JSON HTTP provider. Best-effort. Blocking.

    ``template_id`` is the DLT template id of the saved SMS template the text
    came from: Indian operators drop a bulk SMS that names none, so a send built
    from a template carries it (sheet round 9, BUG-43)."""
    if not sms_enabled() or not to_phone:
        return False
    try:
        url = os.environ["SMS_API_URL"]
        payload = {
            "api_key": os.getenv("SMS_API_KEY"),
            "sender": os.getenv("SMS_SENDER") or "SKOLAR",
            "to": to_phone,
            "message": body,
        }
        if template_id:
            payload["dlt_template_id"] = template_id
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode(),
            headers={
                "Content-Type": "application/json",
                "authkey": os.getenv("SMS_API_KEY") or "",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310 — configured URL only
            return 200 <= resp.status < 300
    except Exception:  # noqa: BLE001
        log.exception("sms send failed (to=%s)", to_phone)
        return False


async def _contacts(db: AsyncSession, user_ids: list[str]) -> list[tuple[str, str | None, str | None]]:
    """Resolve (user_id, email, phone) for each user_id from the shared ``users`` table."""
    if not user_ids:
        return []
    try:
        rows = (await db.execute(
            text("SELECT id::text AS id, email, phone FROM users WHERE id = ANY(:ids)"),
            {"ids": user_ids},
        )).all()
        return [(r.id, r.email, r.phone) for r in rows]
    except Exception:  # noqa: BLE001
        log.exception("contact lookup failed")
        return []


async def dispatch(
    db: AsyncSession,
    *,
    user_ids: list[str],
    subject: str,
    body: str,
    skip_email: Collection[str] = (),
    skip_sms: Collection[str] = (),
    sms_text: str | None = None,
    sms_template_id: str | None = None,
) -> dict[str, int]:
    """Fan a notification out to the enabled outbound channels for these users.

    No-op (and zero queries) when no channel is configured, so the default path
    is free. Otherwise resolves each user's email/phone and sends in worker
    threads. Never raises. Returns ``{"email": n, "sms": n}`` counts of successes.
    ``skip_email`` / ``skip_sms`` are users who turned that channel off.
    ``sms_text`` / ``sms_template_id``: the school's System SMS Template for the
    event (``system_sms.sms_for_event``); without one the SMS is
    "<subject>\n<body>", as it always was.
    """
    if not any_enabled() or not user_ids:
        return {"email": 0, "sms": 0}
    contacts = await _contacts(db, [str(u) for u in user_ids])
    if not contacts:
        return {"email": 0, "sms": 0}

    sms = sms_text if sms_text else f"{subject}\n{body}".strip()

    def _sms(phone: str) -> bool:
        # A DLT id only when a System SMS Template gave one: the call is then
        # exactly the one this made before templates were read.
        return send_sms(phone, sms, template_id=sms_template_id) if sms_template_id else send_sms(phone, sms)

    def _blast() -> dict[str, int]:
        sent = {"email": 0, "sms": 0}
        for uid, email, phone in contacts:
            if email and email_enabled() and uid not in skip_email and send_email(email, subject, body):
                sent["email"] += 1
            if phone and sms_enabled() and uid not in skip_sms and _sms(phone):
                sent["sms"] += 1
        return sent

    try:
        return await asyncio.to_thread(_blast)
    except Exception:  # noqa: BLE001
        log.exception("channel dispatch failed")
        return {"email": 0, "sms": 0}
