"""Outbound email via the Microsoft Graph API (client-credentials flow).

Why this exists: outbound SMTP on this host is heavily restricted — ports 587 and
25 are blocked, leaving Mailjet on 2525 as the only working relay, and both the
connect and the auth failures are silent. Graph sends over plain HTTPS/443, so it
sidesteps the port problem entirely.

Configure with an Entra app registration granted the **application** permission
``Mail.Send`` (admin-consented), then set:

    GRAPH_TENANT_ID=<directory (tenant) id>
    GRAPH_CLIENT_ID=<application (client) id>
    GRAPH_CLIENT_SECRET=<client secret VALUE, not the secret id>
    GRAPH_SENDER=mailbox@yourdomain.com   # the licensed mailbox to send AS

Design contract, matching ``channels.py``:
* never raises — a mail hiccup must never break the thing that triggered it;
  every send logs-and-swallows and returns a bool.
* stdlib only — ``urllib``. No new dependencies.
* blocking IO — callers already run sends in a worker thread.

Note ``Mail.Send`` as an *application* permission grants send-as rights for every
mailbox in the tenant, so scope it in Entra (an application access policy limited
to ``GRAPH_SENDER``) if that is broader than you want.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import threading
from collections.abc import Sequence
import time
import urllib.error
import urllib.parse
import urllib.request

log = logging.getLogger("skolar.graph_mail")

_TOKEN_URL = "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"
_SEND_URL = "https://graph.microsoft.com/v1.0/users/{sender}/sendMail"

# Cached bearer token. Graph tokens last ~1h; re-minting one per email would add a
# round trip to every send and can get throttled, so hold it until it nearly expires.
_lock = threading.Lock()
_token: str | None = None
_token_expires_at: float = 0.0
# Refresh this many seconds before the real expiry, so a token can't lapse mid-send.
_EXPIRY_SKEW = 300.0


def _cfg() -> dict[str, str]:
    return {
        "tenant": (os.getenv("GRAPH_TENANT_ID") or "").strip(),
        "client_id": (os.getenv("GRAPH_CLIENT_ID") or "").strip(),
        "client_secret": (os.getenv("GRAPH_CLIENT_SECRET") or "").strip(),
        "sender": (os.getenv("GRAPH_SENDER") or "").strip(),
    }


def enabled() -> bool:
    """True only when all four settings are present — a partial config would
    fail on every send, so treat it as "not configured" and let SMTP handle it."""
    return all(_cfg().values())


def _fetch_token() -> str | None:
    c = _cfg()
    data = urllib.parse.urlencode({
        "client_id": c["client_id"],
        "client_secret": c["client_secret"],
        "scope": "https://graph.microsoft.com/.default",
        "grant_type": "client_credentials",
    }).encode()
    req = urllib.request.Request(
        _TOKEN_URL.format(tenant=c["tenant"]), data=data, method="POST"
    )
    with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 — fixed MS endpoint
        payload = json.load(resp)
    token = payload.get("access_token")
    if not token:
        return None
    global _token, _token_expires_at
    _token = token
    _token_expires_at = time.time() + float(payload.get("expires_in", 3600)) - _EXPIRY_SKEW
    return token


def _token_get() -> str | None:
    """Return a valid bearer token, minting one only when the cached one is stale."""
    with _lock:
        if _token and time.time() < _token_expires_at:
            return _token
        try:
            return _fetch_token()
        except urllib.error.HTTPError as exc:
            # The token endpoint puts the actionable reason (AADSTS…) in the body,
            # so log it — the bare status alone is not diagnosable.
            body = ""
            try:
                body = exc.read().decode()[:400]
            except Exception:  # noqa: BLE001
                pass
            log.error("graph token failed (%s): %s", exc.code, body)
            return None
        except Exception:  # noqa: BLE001
            log.exception("graph token failed")
            return None


def _attachment(a) -> dict:
    """One Graph ``fileAttachment`` from anything with ``filename``, ``content``
    (str or bytes) and ``mime_type`` — ``mailer.Attachment`` included, without
    importing it, so this module stays free of the SMTP one."""
    raw = a.content.encode("utf-8") if isinstance(a.content, str) else bytes(a.content)
    return {
        "@odata.type": "#microsoft.graph.fileAttachment",
        "name": a.filename,
        "contentType": getattr(a, "mime_type", None) or "application/octet-stream",
        "contentBytes": base64.b64encode(raw).decode("ascii"),
    }


def send(to: str | Sequence[str], subject: str, body: str, *, html: bool = False,
         attachments: Sequence = ()) -> bool:
    """Send one email as ``GRAPH_SENDER``. Best-effort; returns success. Blocking.

    ``to`` takes one address or several. Several go out as ONE message with
    multiple recipients rather than a message each, so everyone sees the same
    thread and nobody has to reconcile duplicates.

    ``attachments`` are sent inline with the message. Graph's sendMail takes a
    request of up to about 4 MB, so a larger file fails (and is logged) rather
    than going out as a link.
    """
    recipients = [to] if isinstance(to, str) else list(to)
    recipients = [a.strip() for a in recipients if a and a.strip()]
    if not enabled() or not recipients:
        return False
    token = _token_get()
    if not token:
        return False
    sender = _cfg()["sender"]
    payload = {
        "message": {
            "subject": subject,
            "body": {"contentType": "HTML" if html else "Text", "content": body or subject},
            "toRecipients": [{"emailAddress": {"address": a}} for a in recipients],
            **({"attachments": [_attachment(a) for a in attachments]} if attachments else {}),
        },
        # These are transactional sends; keeping a copy in the shared mailbox's Sent
        # Items just grows it without anyone reading it.
        "saveToSentItems": False,
    }
    req = urllib.request.Request(
        _SEND_URL.format(sender=urllib.parse.quote(sender)),
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 — fixed Graph endpoint
            # sendMail returns 202 Accepted with an empty body on success.
            return 200 <= resp.status < 300
    except urllib.error.HTTPError as exc:
        body_txt = ""
        try:
            body_txt = exc.read().decode()[:400]
        except Exception:  # noqa: BLE001
            pass
        log.error("graph send failed (to=%s, %s): %s", recipients, exc.code, body_txt)
        return False
    except Exception:  # noqa: BLE001 — a channel must never break the trigger
        log.exception("graph send failed (to=%s)", recipients)
        return False
