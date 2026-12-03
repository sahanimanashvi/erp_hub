"""Notification Delivery, Failed Notifications and Parent Engagement, from the
messages the school has sent (Principal BUG-284, BUG-285).

They said "not in this report yet" under a REPRESENTATIVE tag. comm-service
logs every send (``/api/comm/outbound``): channel, audience, how many people it
was for, how many received it in the app, and what the SMS / e-mail provider
did (sent, partial, failed, suppressed by a notification switch, or no provider
connected). Opens and replies are not recorded, and the reports say so rather
than show a number.

Filters: ``date_from`` / ``date_to`` (when sent), ``channel``, ``status`` (the
provider's outcome), ``audience``.
"""

from __future__ import annotations

from collections import Counter, defaultdict

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

STATUS_LABEL = {"sent": "Sent", "partial": "Partly sent", "failed": "Failed", "suppressed": "Switched off",
                "not_configured": "In-app only (no provider)"}
CHANNEL_LABEL = {"app": "App", "sms": "SMS", "email": "E-mail", "whatsapp": "WhatsApp", "diary": "Diary"}
PROBLEM = ("failed", "partial", "suppressed", "not_configured")


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict) -> list[dict]:
    out: list[dict] = []
    offset = 0
    params = {"channel": filters["channel"]} if filters.get("channel") else {}
    while len(out) < 2000:
        page = (await _get(client, f"{s.comm_service_url}/api/comm/outbound", token, {**params, "limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else (page or [])
        out.extend(items)
        if len(items) < 100:
            break
        offset += 100
    if filters.get("date_from"):
        out = [m for m in out if str(m.get("created_at") or "")[:10] >= filters["date_from"]]
    if filters.get("date_to"):
        out = [m for m in out if str(m.get("created_at") or "")[:10] <= filters["date_to"]]
    if filters.get("status"):
        out = [m for m in out if m.get("provider_status") == filters["status"]]
    if filters.get("audience"):
        want = str(filters["audience"]).strip().lower()
        out = [m for m in out if want in (_audience(m).lower(), str(m.get("audience_type") or "").lower(), str(m.get("audience_value") or "").lower())]
    return out


def _audience(m: dict) -> str:
    return str(m.get("audience_label") or m.get("audience_value") or m.get("audience_type") or "—")


def _n(m: dict, k: str) -> int:
    try:
        return int(m.get(k) or 0)
    except (TypeError, ValueError):
        return 0


def _pct(n: int, d: int) -> str:
    return f"{round(100 * n / d, 1) if d else 0}%"


def _row(m: dict) -> dict:
    return {"sent": str(m.get("created_at") or "")[:16].replace("T", " "), "channel": CHANNEL_LABEL.get(m.get("channel"), m.get("channel") or ""),
            "audience": _audience(m), "subject": m.get("subject") or m.get("template") or "—",
            "recipients": _n(m, "recipient_count"), "delivered": _n(m, "delivered_count"),
            "status": STATUS_LABEL.get(m.get("provider_status"), m.get("provider_status") or ""), "detail": m.get("provider_detail") or ""}


_COLS = [{"key": "sent", "header": "Sent"}, {"key": "channel", "header": "Channel"}, {"key": "audience", "header": "To"},
         {"key": "subject", "header": "Subject"}, {"key": "recipients", "header": "Recipients", "align": "right"},
         {"key": "delivered", "header": "Received in app", "align": "right"}, {"key": "status", "header": "Provider"}]


def delivery(msgs: list[dict]) -> dict:
    rec = sum(_n(m, "recipient_count") for m in msgs)
    got = sum(_n(m, "delivered_count") for m in msgs)
    by = Counter(STATUS_LABEL.get(m.get("provider_status"), m.get("provider_status") or "—") for m in msgs)
    return {
        "summary": [{"label": "Messages sent", "value": len(msgs), "note": None},
                    {"label": "Recipients", "value": rec, "note": None},
                    {"label": "Received in app", "value": got, "note": None},
                    {"label": "Delivery rate", "value": _pct(got, rec), "note": "in-app; opens are not recorded"}],
        "charts": [{"type": "donut", "title": "Provider outcome", "segments": [{"label": k, "value": v} for k, v in by.most_common()]}] if msgs else [],
        "columns": _COLS, "rows": [_row(m) for m in msgs], "live": True,
    }


def failed(msgs: list[dict]) -> dict:
    bad = [m for m in msgs if m.get("provider_status") in PROBLEM or _n(m, "delivered_count") < _n(m, "recipient_count")]
    by = Counter(STATUS_LABEL.get(m.get("provider_status"), m.get("provider_status") or "—") for m in bad)
    return {
        "summary": [{"label": "Messages with a problem", "value": len(bad), "note": f"of {len(msgs)} sent"},
                    {"label": "Recipients missed", "value": sum(max(0, _n(m, "recipient_count") - _n(m, "delivered_count")) for m in bad), "note": None},
                    {"label": "Most common", "value": by.most_common(1)[0][0] if by else "—", "note": None}],
        "charts": [{"type": "bar", "title": "Problems by kind", "points": [{"label": k, "value": v} for k, v in by.most_common()]}] if bad else [],
        "columns": [*_COLS, {"key": "detail", "header": "What happened"}], "rows": [_row(m) for m in bad], "live": True,
    }


def parent_engagement(msgs: list[dict]) -> dict:
    to_parents = [m for m in msgs if "parent" in f"{m.get('audience_value') or ''} {m.get('audience_label') or ''}".lower()]
    rec = sum(_n(m, "recipient_count") for m in to_parents)
    got = sum(_n(m, "delivered_count") for m in to_parents)
    by: dict[str, list] = defaultdict(lambda: [0, 0, 0])
    for m in to_parents:
        e = by[CHANNEL_LABEL.get(m.get("channel"), m.get("channel") or "—")]
        e[0] += 1
        e[1] += _n(m, "recipient_count")
        e[2] += _n(m, "delivered_count")
    return {
        "summary": [{"label": "Messages to parents", "value": len(to_parents), "note": None},
                    {"label": "Parents reached", "value": got, "note": f"of {rec}"},
                    {"label": "Reach rate", "value": _pct(got, rec), "note": None},
                    {"label": "Opened / replied", "value": "—", "note": "not recorded by the app"}],
        "charts": [{"type": "bar", "title": "Parents reached by channel", "points": [{"label": k, "value": v[2]} for k, v in by.items()]}] if by else [],
        "columns": [{"key": "channel", "header": "Channel"}, {"key": "messages", "header": "Messages", "align": "right"},
                    {"key": "recipients", "header": "Parents", "align": "right"}, {"key": "reached", "header": "Reached", "align": "right"},
                    {"key": "rate", "header": "Reach rate", "align": "right"}],
        "rows": [{"channel": k, "messages": v[0], "recipients": v[1], "reached": v[2], "rate": _pct(v[2], v[1])} for k, v in by.items()],
        "live": True,
    }


BUILDERS = {"comm.notification_delivery": delivery, "comm.failed_notifications": failed, "comm.parent_engagement": parent_engagement}
