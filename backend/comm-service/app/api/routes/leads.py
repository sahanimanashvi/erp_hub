"""Sales leads from the marketing site's "Book a Demo" form.

Deliberately PUBLIC and school-less: the person filling this in has no account
and no tenant yet — they are asking to become one. So there is no auth and no
RLS. The lead is emailed to the sales inbox and kept in marketing_leads, which
the marketing page (GET /api/marketing/leads) lists with whether it was emailed.

Mail goes over Microsoft Graph, falling back to SMTP — the same transactional
path auth-service uses for credential mail. NOT skolar_common.channels: that is
gated on NOTIFY_CHANNELS, which is a school's notification opt-in and has no
business deciding whether a sales enquiry reaches the sales inbox.

Being public, it is rate-limited by IP: a demo form is a spam magnet, and the
cost of an unthrottled one is somebody's inbox.
"""

from __future__ import annotations

import asyncio
import re
import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, Field
from skolar_common import graph_mail
from skolar_common.mailer import SmtpConfig, send_email
from skolar_common.exceptions import AppError, TooManyRequestsError
from skolar_common.logging import get_logger

from sqlalchemy.ext.asyncio import AsyncSession

from app import meta_capi
from app.api.deps import get_db
from app.models import MarketingLead
from app.settings import get_settings

router = APIRouter(prefix="/api/leads", tags=["leads"])
log = get_logger("leads")
_settings = get_settings()

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class _Unprocessable(AppError):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    code = "unprocessable"


class _NotDelivered(AppError):
    """Mail could not be handed to a transport. A 502 rather than a 500: the
    request was fine, the thing we depend on was not."""

    status_code = status.HTTP_502_BAD_GATEWAY
    code = "not_delivered"

# Where demo requests land. Comma-separated, and overridable via LEADS_INBOX so a
# different team can own the inbox without a code change. Everyone listed gets the
# SAME message rather than a copy each, so replies stay on one thread.
_DEFAULT_INBOX = "skolar@xenocipher.com,bheem.prakash@xenocipher.com"

# Five per IP per hour. Generous for a real school, useless for a bot.
_WINDOW_SECONDS = 3600
_MAX_PER_WINDOW = 5
_seen: dict[str, list[float]] = {}


# The WhatsApp consent wording shown on the demo form. Mirrors
# frontend/website/lib/consent.ts: the browser posts straight here (skolarbot.com
# routes /api to the gateway), so the server records the wording itself rather
# than trusting whatever text a client sends. Change both together and bump the
# version, so every past consent still points at the words that person saw.
WHATSAPP_CONSENT_VERSION = "2026-09-13"
WHATSAPP_CONSENT_TEXT = (
    "Send me SkolarBot updates, offers and event invites on WhatsApp. "
    "I can reply STOP at any time to stop them."
)


class LeadIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=254)
    school: str = Field(min_length=1, max_length=200)
    phone: str = Field(default="", max_length=40)
    message: str = Field(default="", max_length=4000)

    # WhatsApp marketing consent. Optional and never pre-ticked on the form; the
    # website's own route supplies the exact wording and time the visitor saw, so
    # the record says what was agreed to, not merely that a box was ticked.
    whatsapp_consent: bool = False
    consent_text: str = Field(default="", max_length=500)
    consent_version: str = Field(default="", max_length=40)
    consent_at: str = Field(default="", max_length=40)
    consent_source: str = Field(default="", max_length=200)

    # Honeypot: a hidden field no human fills in. A bot fills every input it
    # finds, so a non-empty value here is the cheapest spam signal there is.
    website: str = Field(default="", max_length=200)

    # Attribution, for the Marketing page: the page the form was on, the site
    # that referred the visitor and the campaign tags they first arrived with.
    # The tracker in lib/track.ts fills these; an old client sends none.
    source_path: str = Field(default="", max_length=300)
    referrer: str = Field(default="", max_length=300)
    utm_source: str = Field(default="", max_length=100)
    utm_medium: str = Field(default="", max_length=100)
    utm_campaign: str = Field(default="", max_length=150)
    utm_content: str = Field(default="", max_length=150)
    # Meta's click id from the landing URL: which ad click this lead came from,
    # for our own records. The Conversions API gets Meta's own fbc cookie
    # instead, never this field.
    fbclid: str = Field(default="", max_length=500)
    visitor_id: str = Field(default="", max_length=64)

    # Meta Conversions API (app/meta_capi.py). event_id is the id the browser
    # Pixel sent its own Lead with, so Meta counts the two as one; fbp/fbc are
    # Meta's own browser cookies, which match the lead to the ad click.
    event_id: str = Field(default="", max_length=64)
    fbp: str = Field(default="", max_length=200)
    fbc: str = Field(default="", max_length=500)
    event_source_url: str = Field(default="", max_length=500)


def lead_email(body: LeadIn) -> tuple[str, str]:
    """Subject and text of the sales email, including the consent record.

    The lead is also kept in marketing_leads, but this email remains the consent
    evidence a person actually reads: who agreed, to what wording, when and where. Without consent the lead may be
    contacted about the demo they asked for, and nothing else.
    """
    school = body.school.strip()
    phone = body.phone.strip() or "—"
    message = body.message.strip() or "—"
    if body.whatsapp_consent:
        consent = (
            "WhatsApp updates: YES — opted in\n"
            f"  When    : {body.consent_at or 'not recorded'}\n"
            f"  Where   : {body.consent_source or 'website form'}\n"
            f"  Version : {body.consent_version or '—'}\n"
            f"  Wording : \"{body.consent_text}\"\n"
        )
    else:
        consent = (
            "WhatsApp updates: NO — contact about this demo request only; "
            "no marketing messages.\n"
        )
    text = (
        f"New demo request from the Skolar Bot website.\n\n"
        f"Name    : {body.name.strip()}\n"
        f"Email   : {body.email.strip()}\n"
        f"School  : {school}\n"
        f"Phone   : {phone}\n\n"
        f"Message :\n{message}\n\n"
        f"{consent}\n"
        f"{lead_source(body)}"
    )
    return f"Demo request — {school}", text


def lead_source(body: LeadIn) -> str:
    """Where the lead came from, for the sales email: the campaign tags the
    visitor first arrived with, and the page the form was on."""
    rows = [
        ("Campaign", body.utm_campaign), ("Source", body.utm_source), ("Medium", body.utm_medium),
        ("Content", body.utm_content), ("Meta click", body.fbclid),
        ("Referrer", body.referrer), ("Form on", body.source_path),
    ]
    lines = [f"  {label:<10}: {value.strip()}" for label, value in rows if value.strip()]
    if not any(v.strip() for _, v in rows[:5]):
        lines.insert(0, "  (no campaign tags: direct, search or a shared link)")
    return "Came from:\n" + "\n".join(lines) + "\n"


def _throttled(ip: str) -> bool:
    now = time.time()
    hits = [t for t in _seen.get(ip, []) if now - t < _WINDOW_SECONDS]
    _seen[ip] = hits
    if len(hits) >= _MAX_PER_WINDOW:
        return True
    hits.append(now)
    return False


async def _deliver(to: list[str], subject: str, body: str) -> bool:
    """Graph first (HTTPS/443, so the blocked outbound SMTP ports do not apply),
    then SMTP. Mirrors auth-service's transactional sender."""
    if graph_mail.enabled():
        if await asyncio.to_thread(graph_mail.send, to, subject, body):
            return True
        # graph_mail logged why; fall through to SMTP if it is configured.
    import os

    cfg = SmtpConfig(
        host=os.getenv("SMTP_HOST", ""),
        port=int(os.getenv("SMTP_PORT") or 587),
        user=os.getenv("SMTP_USER", ""),
        password=os.getenv("SMTP_PASSWORD", ""),
        from_addr=os.getenv("SMTP_FROM", ""),
        from_name=os.getenv("SMTP_FROM_NAME", "Skolar"),
    )
    if not cfg.configured:
        log.warning("lead_email_not_configured", extra={"to": to})
        return False
    return await send_email(cfg, to=", ".join(to), subject=subject, body=body)


def _inboxes() -> list[str]:
    """Every address a lead should reach, in order. Comma-separated in config."""
    import os

    raw = (os.getenv("LEADS_INBOX") or _DEFAULT_INBOX).strip()
    return [a.strip() for a in raw.split(",") if a.strip()]


def client_ip(request: Request) -> str:
    """The visitor's address, not the proxy's. Behind nginx and the website's
    /api rewrite, request.client is the last hop; the first X-Forwarded-For
    entry is the browser. Without this every visitor shared one rate limit."""
    fwd = request.headers.get("x-forwarded-for", "")
    if fwd:
        return fwd.split(",")[0].strip() or "unknown"
    return (request.client.host if request.client else "") or "unknown"


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_lead(
    body: LeadIn, request: Request, db: AsyncSession = Depends(get_db, scope="function")
) -> dict:
    if body.website.strip():
        # Silently accept so the bot does not learn it was caught.
        log.info("lead_honeypot", extra={"email": body.email})
        return {"ok": True}

    email = body.email.strip()
    if not _EMAIL_RE.match(email):
        raise _Unprocessable("Please enter a valid email.")

    ip = client_ip(request)
    if _throttled(ip):
        raise TooManyRequestsError("Too many requests. Please try again later.")

    school = body.school.strip()
    if body.whatsapp_consent:
        if not body.phone.strip():
            raise _Unprocessable("Add your phone number to get updates on WhatsApp.")
        body = body.model_copy(
            update={
                "consent_text": WHATSAPP_CONSENT_TEXT,
                "consent_version": WHATSAPP_CONSENT_VERSION,
                "consent_at": datetime.now(UTC).isoformat(timespec="seconds"),
                "consent_source": (
                    request.headers.get("referer") or body.consent_source or "skolarbot.com demo form"
                )[:200],
            }
        )
    subject, text = lead_email(body)

    sent = await _deliver(_inboxes(), subject, text)

    # The lead is logged either way, so neither a mail outage nor a database
    # one loses the visitor's details.
    log.info(
        "lead_received",
        extra={
            "email": email,
            "school": school,
            "emailed": sent,
            "inbox": _inboxes(),
            "whatsapp_consent": body.whatsapp_consent,
            "consent_at": body.consent_at or None,
        },
    )
    # Kept even when the email failed — that is precisely the lead you would
    # otherwise never hear about. Best effort: a database hiccup must not turn a
    # delivered lead into an error on the visitor's screen.
    stored = False
    try:
        db.add(MarketingLead(
            name=body.name.strip()[:120], email=email[:254], school=school[:200],
            phone=body.phone.strip()[:40], message=body.message.strip()[:4000],
            whatsapp_consent=body.whatsapp_consent,
            consent_at=datetime.fromisoformat(body.consent_at) if body.consent_at else None,
            source_path=body.source_path[:300], referrer=body.referrer[:300],
            utm_source=body.utm_source[:100], utm_medium=body.utm_medium[:100],
            utm_campaign=body.utm_campaign[:150], utm_content=body.utm_content[:150],
            fbclid=body.fbclid[:500], visitor_id=body.visitor_id[:64],
            emailed=sent, inbox=",".join(_inboxes())[:300],
        ))
        await db.commit()
        stored = True
    except Exception as exc:  # noqa: BLE001 — logged, never surfaced
        log.warning("lead_store_failed", extra={"email": email, "error": str(exc)[:200]})
    # Received means it reached sales by either road: the inbox, or the stored
    # lead on the marketing page. Answering 502 for a lead that was kept told the
    # visitor to "email us directly" about a request we already had, and every
    # demo form failed whenever mail was off (WEB-048, WEB-057, WEB-079). Only a
    # lead that went nowhere is an error.
    if not (sent or stored):
        raise _NotDelivered("We could not send that just now. Please email us directly.")
    # Only for a lead that answers 201 — the same rule the browser Pixel follows,
    # so a failed submission never counts as a conversion on either side.
    meta_capi.send_lead(
        event_id=body.event_id.strip(),
        email=email,
        phone=body.phone,
        client_ip=ip,
        user_agent=request.headers.get("user-agent", "")[:500],
        fbp=body.fbp.strip(),
        fbc=body.fbc.strip(),
        # Without its query string: utm_* and fbclid stay in our own records.
        event_source_url=(body.event_source_url.strip() or request.headers.get("referer", ""))[:500].split("?")[0],
    )
    return {"ok": True}
