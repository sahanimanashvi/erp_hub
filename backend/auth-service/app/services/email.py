"""Outbound email over SMTP (e.g. Gmail).

Best-effort: if SMTP isn't configured, we log and no-op so account provisioning
never fails just because mail delivery is unavailable. Sending runs in a worker
thread (smtplib is blocking) to avoid stalling the event loop.
"""

from __future__ import annotations

import asyncio
import smtplib
from email.message import EmailMessage

from skolar_common import graph_mail
from skolar_common.logging import get_logger

from app.settings import AuthSettings

log = get_logger("email")


def _send_sync(settings: AuthSettings, to: str, subject: str, body_text: str) -> None:
    from_addr = settings.smtp_from or settings.smtp_user
    msg = EmailMessage()
    msg["From"] = f"{settings.smtp_from_name} <{from_addr}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body_text)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
        server.starttls()
        server.login(settings.smtp_user, settings.smtp_password)
        server.send_message(msg)


async def send_email(settings: AuthSettings, *, to: str, subject: str, body_text: str) -> bool:
    """Send a plain-text email. Returns True if delivered, False if skipped/failed.

    Prefers Microsoft Graph when configured (HTTPS/443, so the blocked outbound
    SMTP ports don't apply), falling back to SMTP.
    """
    if graph_mail.enabled():
        if await asyncio.to_thread(graph_mail.send, to, subject, body_text):
            log.info("email_sent", extra={"to": to, "subject": subject, "via": "graph"})
            return True
        # graph_mail logged the reason; try SMTP only if it is actually configured.
        if not (settings.smtp_host and settings.smtp_user and settings.smtp_password):
            return False
    if not (settings.smtp_host and settings.smtp_user and settings.smtp_password):
        log.warning("email_not_configured — email skipped", extra={"to": to, "subject": subject})
        return False
    try:
        await asyncio.to_thread(_send_sync, settings, to, subject, body_text)
        log.info("email_sent", extra={"to": to, "subject": subject})
        return True
    except Exception as exc:  # noqa: BLE001 — never let email break the request
        log.error("email_failed", extra={"to": to, "error": str(exc)})
        return False


async def send_temp_password_email(
    settings: AuthSettings, *, to: str, password: str,
    school_name: str | None = None, role: str | None = None, school_slug: str | None = None,
) -> bool:
    school = school_name or "your school"
    # Role-aware wording: super-admin onboarding (role=None) keeps the principal
    # phrasing; teacher/staff provisioning reads "A teacher account …" etc.
    account = f"A {role} account" if role else "A principal account"
    subject = "Your Skolar login credentials"
    body = (
        "Welcome to Skolar!\n\n"
        f"{account} has been set up for you at {school}.\n\n"
        f"    Sign in at:         {settings.login_page_url(school_slug)}\n"
        f"    Login email:        {to}\n"
        f"    Temporary password: {password}\n\n"
        "After signing in, change your password from Settings → Security.\n\n"
        "If you didn't expect this email, you can ignore it.\n\n"
        "— The Skolar team"
    )
    return await send_email(settings, to=to, subject=subject, body_text=body)


async def send_password_reset_link_email(
    settings: AuthSettings, *, to: str, link: str, minutes: int
) -> bool:
    """Email the link that lets the owner choose a new password.

    Nothing about the account has changed when this is sent, and the mail says
    so: someone else typing your address costs you nothing but this email.
    The link is never logged (send_email logs only the address and subject).
    """
    subject = "Reset your Skolar password"
    body = (
        "Hi,\n\n"
        "Someone (hopefully you) asked to reset the password for the Skolar "
        f"account {to}.\n\n"
        "Choose a new password here:\n\n"
        f"    {link}\n\n"
        f"The link works once and expires in {minutes} minutes.\n\n"
        "If you didn't ask for this, ignore this email: your password has not "
        "changed.\n\n"
        "— The Skolar team"
    )
    return await send_email(settings, to=to, subject=subject, body_text=body)
