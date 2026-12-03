"""Outbound email over SMTP, with optional file attachments.

Shared because more than one service needs to send mail: auth-service for
credential and notification mail, analytics-service for scheduled reports.

Best-effort by design — an unconfigured or unreachable SMTP server returns
``False`` rather than raising, so a caller can record "not delivered" and carry
on. Nothing here decides what that means; the caller does. ``smtplib`` is
blocking, so sending runs in a worker thread.
"""

from __future__ import annotations

import asyncio
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from skolar_common.logging import get_logger

log = get_logger("mailer")


@dataclass(frozen=True)
class SmtpConfig:
    host: str = ""
    port: int = 587
    user: str = ""
    password: str = ""
    from_addr: str = ""
    from_name: str = "Skolar"

    @property
    def configured(self) -> bool:
        return bool(self.host and self.user and self.password)

    @property
    def sender(self) -> str:
        return self.from_addr or self.user


@dataclass(frozen=True)
class Attachment:
    filename: str
    # Text (a CSV) or bytes (an .xlsx).
    content: str | bytes
    mime_type: str = "text/csv"


def _send_sync(cfg: SmtpConfig, to: str, subject: str, body: str,
               attachments: tuple[Attachment, ...]) -> None:
    msg = EmailMessage()
    msg["From"] = f"{cfg.from_name} <{cfg.sender}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    for att in attachments:
        maintype, _, subtype = att.mime_type.partition("/")
        msg.add_attachment(
            att.content.encode("utf-8") if isinstance(att.content, str) else att.content,
            maintype=maintype or "text", subtype=subtype or "plain",
            filename=att.filename,
        )
    with smtplib.SMTP(cfg.host, cfg.port, timeout=20) as server:
        server.starttls()
        server.login(cfg.user, cfg.password)
        server.send_message(msg)


async def send_email(
    cfg: SmtpConfig, *, to: str, subject: str, body: str,
    attachments: tuple[Attachment, ...] = (),
) -> bool:
    """Send one plain-text email. True if handed to the server, False if SMTP is
    unconfigured or the send failed."""
    if not cfg.configured:
        log.warning("smtp_not_configured", extra={"to": to, "subject": subject})
        return False
    try:
        await asyncio.to_thread(_send_sync, cfg, to, subject, body, attachments)
        log.info("email_sent", extra={"to": to, "subject": subject})
        return True
    except Exception as exc:  # noqa: BLE001 — delivery must never raise into a caller
        log.error("email_failed", extra={"to": to, "error": str(exc)})
        return False
