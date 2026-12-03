"""WhatsApp — template messages through the WhatsApp Business Cloud API.

A message a business starts (a class reminder, a notice) must be an approved
*template* on WhatsApp: free text is only allowed inside a 24-hour window the
recipient opened. So every automatic send here names a template and fills its numbered
body placeholders ({{1}}, {{2}}, …) in order.

Speaks Meta's Cloud API payload. Providers that accept the same payload at their
own address (e.g. 360dialog) work by setting WHATSAPP_API_URL.

    WHATSAPP_ACCESS_TOKEN=<permanent access token>        # WHATSAPP_TOKEN also read
    WHATSAPP_PHONE_NUMBER_ID=<the sending number's id, not the number>
    WHATSAPP_API_URL=https://graph.facebook.com/v21.0     # optional
    WHATSAPP_LANG=en                                      # template language code
    WHATSAPP_COUNTRY_CODE=91                              # for 10-digit local numbers

    # Communication > WhatsApp (a message the school writes, ``send_message``):
    WHATSAPP_TEMPLATE_NAME=<approved template with one body parameter, {{1}}>
    WHATSAPP_TEMPLATE_LANG=en                             # its language (else WHATSAPP_LANG)

A business-started message outside the 24-hour window must be a template, so
with WHATSAPP_TEMPLATE_NAME set the school's text goes out as that template's
single body parameter. Without it the text goes as a plain "text" message,
which WhatsApp delivers only inside the window (and refuses otherwise, which
the send's result says in WhatsApp's words).

Same contract as ``channels``: stdlib only, never raises, blocking sends run in
worker threads.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import urllib.error
import urllib.request
from dataclasses import dataclass, field

log = logging.getLogger("skolar.whatsapp")

DEFAULT_API = "https://graph.facebook.com/v21.0"


def _token() -> str:
    return (os.getenv("WHATSAPP_ACCESS_TOKEN") or os.getenv("WHATSAPP_TOKEN") or "").strip()


def enabled() -> bool:
    return bool(_token() and (os.getenv("WHATSAPP_PHONE_NUMBER_ID") or "").strip())


def message_template() -> tuple[str, str] | None:
    """(name, language) of the template a written message goes out on, or None
    for a plain text message (``send_message``)."""
    name = (os.getenv("WHATSAPP_TEMPLATE_NAME") or "").strip()
    if not name:
        return None
    lang = (os.getenv("WHATSAPP_TEMPLATE_LANG") or os.getenv("WHATSAPP_LANG") or "en").strip()
    return name, lang


def template_name(key: str, default: str) -> str:
    """A template's name on WhatsApp, overridable per install: WHATSAPP_TEMPLATE_<KEY>."""
    return (os.getenv(f"WHATSAPP_TEMPLATE_{key.upper()}") or default).strip()


def normalise(phone: str | None) -> str | None:
    """Digits in international form without '+', or None when it cannot be one.

    A bare 10-digit number is taken as local and given WHATSAPP_COUNTRY_CODE; a
    leading 0 trunk prefix is dropped first.
    """
    if not phone:
        return None
    digits = re.sub(r"\D", "", str(phone))
    if digits.startswith("00"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10:
        digits = (os.getenv("WHATSAPP_COUNTRY_CODE") or "91") + digits
    return digits if 11 <= len(digits) <= 15 else None


def _payload(to: str, template: str, params: list[str], lang: str) -> dict:
    body = {
        "messaging_product": "whatsapp",
        "to": to,
        "type": "template",
        "template": {"name": template, "language": {"code": lang}},
    }
    if params:
        body["template"]["components"] = [
            {
                "type": "body",
                # WhatsApp rejects newlines/tabs and runs of spaces in parameters.
                "parameters": [
                    {"type": "text", "text": re.sub(r"\s+", " ", str(p)).strip()[:1024] or "-"}
                    for p in params
                ],
            }
        ]
    return body


def _text_payload(to: str, body: str) -> dict:
    return {
        "messaging_product": "whatsapp",
        "to": to,
        "type": "text",
        "text": {"preview_url": False, "body": body[:4096]},
    }


def send_template(to: str, template: str, params: list[str], lang: str | None = None) -> tuple[bool, str]:
    """Send one template message. Returns (accepted, message id or the reason). Blocking."""
    if not enabled():
        return False, "not_configured"
    number = normalise(to)
    if not number:
        return False, "invalid_number"
    return _post(number, _payload(number, template, params, lang or os.getenv("WHATSAPP_LANG") or "en"),
                 what=template)


def send_message(to: str, body: str) -> tuple[bool, str]:
    """Send one message the school wrote: as the single body parameter of
    WHATSAPP_TEMPLATE_NAME when that is set, else as a plain text message.
    Same result as ``send_template``: (accepted, message id or the reason),
    "not_configured" without credentials. Blocking, never raises."""
    if not enabled():
        return False, "not_configured"
    number = normalise(to)
    if not number:
        return False, "invalid_number"
    if not (body or "").strip():
        return False, "empty_message"
    tpl = message_template()
    if tpl:
        return send_template(number, tpl[0], [body], lang=tpl[1])
    return _post(number, _text_payload(number, body.strip()), what="text")


def _post(number: str, payload: dict, *, what: str) -> tuple[bool, str]:
    url = (os.getenv("WHATSAPP_API_URL") or DEFAULT_API).rstrip("/")
    url = f"{url}/{os.environ['WHATSAPP_PHONE_NUMBER_ID'].strip()}/messages"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {_token()}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310 — configured URL only
            data = json.loads(resp.read() or b"{}")
            ids = [m.get("id") for m in data.get("messages") or [] if isinstance(m, dict)]
            return True, (ids[0] if ids else "accepted")
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read() or b"{}").get("error") or {}
            reason = err.get("message") or f"HTTP {e.code}"
        except Exception:  # noqa: BLE001
            reason = f"HTTP {e.code}"
        log.warning("whatsapp send refused (to=%s, %s): %s", number, what, reason)
        return False, reason[:300]
    except Exception as e:  # noqa: BLE001 — a channel must never break the trigger
        log.exception("whatsapp send failed (to=%s)", number)
        return False, str(e)[:300]


@dataclass
class Outcome:
    sent: int = 0
    failed: int = 0
    skipped: int = 0  # no usable number
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "sent": self.sent,
            "failed": self.failed,
            "skipped": self.skipped,
            "errors": self.errors[:5],
        }


async def send_many(phones: list[str | None], template: str, params: list[str]) -> Outcome:
    """Send the same template to many numbers, once per distinct number. Never raises."""
    out = Outcome()
    if not enabled():
        return out
    seen: set[str] = set()
    targets: list[str] = []
    for p in phones:
        n = normalise(p)
        if not n:
            out.skipped += 1
        elif n not in seen:
            seen.add(n)
            targets.append(n)

    def _blast() -> None:
        for n in targets:
            ok, detail = send_template(n, template, params)
            if ok:
                out.sent += 1
            else:
                out.failed += 1
                if detail not in out.errors:
                    out.errors.append(detail)

    try:
        await asyncio.to_thread(_blast)
    except Exception:  # noqa: BLE001
        log.exception("whatsapp fan-out failed")
    return out


__all__ = [
    "Outcome", "enabled", "message_template", "normalise", "send_many", "send_message", "send_template",
    "template_name",
]
