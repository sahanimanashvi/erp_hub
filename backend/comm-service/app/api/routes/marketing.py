"""Marketing analytics for skolarbot.com.

Two halves:

* ``POST /api/marketing/events`` — the website's own tracker sends every page
  view and form event here, in parallel with its GTM push. Public, no auth, no
  PII: a random visitor id from localStorage, the path, the referring host and
  the campaign tags. Rate-limited per IP so a script cannot inflate the numbers
  for free.

* ``GET /api/marketing/summary`` and ``/leads`` — behind an access key, not a
  portal login, so the marketing team can open the page without a super-admin
  account: ``X-Marketing-Key`` must equal ``MARKETING_ACCESS_KEY``. Visitors,
  page views, demo requests, conversion, top pages, sources, devices, and the
  demo requests themselves with their attribution.

Why first-party rather than the GA4 Data API: nobody on the platform holds a
Google service account with access to the property, and a marketing page that
is blank until someone in Google Cloud grants one is not a marketing page. GA4
stays wired through GTM for the deeper reports; this answers the everyday
questions from data the platform already owns.
"""
from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

import hmac
import os

from fastapi import APIRouter, Depends, Header, Query, Request, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import ForbiddenError, TooManyRequestsError
from skolar_common.logging import get_logger
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import meta_capi
from app.api.deps import get_db
from app.api.routes.leads import client_ip
from app.models import MarketingLead, SiteEvent

router = APIRouter(prefix="/api/marketing", tags=["marketing"])
log = get_logger("marketing")

# Events the tracker may send. An allow-list, so the table cannot fill with
# whatever names a curious visitor invents in the console.
EVENTS = {
    "pageview",
    "demo_request_submitted",
    "demo_request_failed",
    "apk_download_clicked",
    "app_notify_submitted",
    "portal_opened",        # a tile on /demo → a portal sign-in
    "live_demo_clicked",
    "book_demo_viewed",     # /book-demo opened (Meta ViewContent)
    "demo_portal_open",     # a portal tile picked on /demo (Meta DemoPortalOpen)
}

_WINDOW_SECONDS = 600
_MAX_PER_WINDOW = 300   # a real visitor sends a few dozen events in ten minutes
_seen: dict[str, list[float]] = {}


def _throttled(ip: str) -> bool:
    now = time.time()
    hits = [t for t in _seen.get(ip, []) if now - t < _WINDOW_SECONDS]
    hits.append(now)
    _seen[ip] = hits
    if len(_seen) > 5000:  # forget the quiet ones rather than grow forever
        for k in [k for k, v in _seen.items() if now - v[-1] > _WINDOW_SECONDS]:
            _seen.pop(k, None)
    return len(hits) > _MAX_PER_WINDOW


class EventIn(BaseModel):
    event: str = Field(min_length=1, max_length=64)
    path: str = Field(default="/", max_length=300)
    referrer: str = Field(default="", max_length=600)
    utm_source: str = Field(default="", max_length=100)
    utm_medium: str = Field(default="", max_length=100)
    utm_campaign: str = Field(default="", max_length=150)
    visitor_id: str = Field(default="", max_length=64)
    session_id: str = Field(default="", max_length=64)
    device: str = Field(default="", max_length=16)
    props: dict = Field(default_factory=dict)
    # Meta's browser cookies and the page, for the events this route also sends
    # to the Conversions API (book_demo_viewed). Passed on, never stored.
    fbp: str = Field(default="", max_length=200)
    fbc: str = Field(default="", max_length=500)
    event_source_url: str = Field(default="", max_length=500)


def _host(url: str) -> str:
    if not url:
        return ""
    try:
        host = urlsplit(url).netloc.lower()
    except ValueError:
        return ""
    return host[4:] if host.startswith("www.") else host


@router.post("/events", status_code=status.HTTP_202_ACCEPTED)
async def ingest(body: EventIn, request: Request, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    if body.event not in EVENTS:
        # Accepted and dropped: a 4xx would show up in the visitor's console for
        # a thing that is not their problem.
        return {"ok": True}
    if _throttled(client_ip(request)):
        raise TooManyRequestsError("Too many events.")
    ref = _host(body.referrer)
    # Our own site is not a source — an internal click carries the page as
    # its referrer, which would make skolarbot.com the top referrer forever.
    if ref.endswith("skolarbot.com"):
        ref = ""
    # Only small, flat props survive; nothing that could carry an email or a name.
    props = {k: v for k, v in body.props.items()
             if isinstance(k, str) and len(k) <= 40 and isinstance(v, (str, int, float, bool))
             and not (isinstance(v, str) and (len(v) > 120 or "@" in v))}
    db.add(SiteEvent(
        event=body.event, path=body.path[:300].split("?")[0], referrer_host=ref[:200],
        utm_source=body.utm_source[:100], utm_medium=body.utm_medium[:100],
        utm_campaign=body.utm_campaign[:150], visitor_id=body.visitor_id[:64],
        session_id=body.session_id[:64],
        device=body.device if body.device in ("mobile", "tablet", "desktop") else "",
        props=dict(list(props.items())[:20]),
    ))
    await db.commit()
    if body.event == "book_demo_viewed":
        event_id = body.props.get("event_id")
        meta_capi.send_view_content(
            event_id=event_id if isinstance(event_id, str) else "",
            # X-Real-IP is what nginx saw; the first X-Forwarded-For entry is
            # whatever the client chose to put there.
            client_ip=request.headers.get("x-real-ip") or client_ip(request),
            user_agent=request.headers.get("user-agent", "")[:500],
            fbp=body.fbp.strip(),
            fbc=body.fbc.strip(),
            event_source_url=body.event_source_url.strip().split("?")[0],
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# Reads — gated by a shared access key
# ---------------------------------------------------------------------------
# The default is the key the business asked for. It is deliberately overridable
# from the environment (MARKETING_ACCESS_KEY) because an eight-digit number is a
# door with a sticker on it — change it there, restart the backend, done.
_DEFAULT_KEY = "12345678"
_bad_keys: dict[str, list[float]] = {}


def _access_key() -> str:
    return (os.getenv("MARKETING_ACCESS_KEY") or _DEFAULT_KEY).strip()


def _require_key(request: Request, x_marketing_key: str = Header(default="")) -> None:
    # A wrong key costs the caller a slot in a per-IP budget, so the eight
    # digits cannot simply be walked through.
    ip = client_ip(request)
    now = time.time()
    tries = [t for t in _bad_keys.get(ip, []) if now - t < 600]
    if len(tries) >= 20:
        raise TooManyRequestsError("Too many wrong keys. Try again later.")
    if not hmac.compare_digest(x_marketing_key.strip(), _access_key()):
        tries.append(now)
        _bad_keys[ip] = tries
        raise ForbiddenError("Access key required")
    _bad_keys.pop(ip, None)


def _since(days: int) -> datetime:
    days = max(1, min(days, 365))
    return datetime.now(UTC) - timedelta(days=days)


@router.get("/summary")
async def summary(
    days: int = Query(30, ge=1, le=365),
    _: None = Depends(_require_key),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> dict:
    since = _since(days)
    prev_since = since - (datetime.now(UTC) - since)  # the window before, same length
    ev = SiteEvent
    day = func.date_trunc("day", ev.ts)

    async def count(event: str, start: datetime, end: datetime | None = None) -> int:
        q = select(func.count()).where(ev.event == event, ev.ts >= start)
        if end is not None:
            q = q.where(ev.ts < end)
        return int((await db.execute(q)).scalar_one())

    async def visitors(start: datetime, end: datetime | None = None) -> int:
        q = select(func.count(func.distinct(ev.visitor_id))).where(
            ev.event == "pageview", ev.ts >= start, ev.visitor_id != "")
        if end is not None:
            q = q.where(ev.ts < end)
        return int((await db.execute(q)).scalar_one())

    pageviews = await count("pageview", since)
    pageviews_prev = await count("pageview", prev_since, since)
    uniques = await visitors(since)
    uniques_prev = await visitors(prev_since, since)
    apk = await count("apk_download_clicked", since)
    portal = await count("portal_opened", since)
    notify = await count("app_notify_submitted", since)

    leads_q = select(func.count()).where(MarketingLead.created_at >= since)
    leads = int((await db.execute(leads_q)).scalar_one())
    leads_prev = int((await db.execute(
        select(func.count()).where(MarketingLead.created_at >= prev_since, MarketingLead.created_at < since)
    )).scalar_one())
    consents = int((await db.execute(
        select(func.count()).where(MarketingLead.created_at >= since, MarketingLead.whatsapp_consent.is_(True))
    )).scalar_one())
    failed = await count("demo_request_failed", since)

    # Daily series: page views, unique visitors and demo requests, one row per day.
    pv_rows = (await db.execute(
        select(day.label("d"),
               func.count().label("pv"),
               func.count(func.distinct(ev.visitor_id)).label("uv"))
        .where(ev.event == "pageview", ev.ts >= since).group_by("d").order_by("d")
    )).all()
    lead_day = func.date_trunc("day", MarketingLead.created_at)
    lead_rows = (await db.execute(
        select(lead_day.label("d"), func.count().label("n"))
        .where(MarketingLead.created_at >= since).group_by("d").order_by("d")
    )).all()
    series: dict[str, dict] = {}
    start_day = since.replace(hour=0, minute=0, second=0, microsecond=0)
    for i in range(days + 1):
        d = (start_day + timedelta(days=i)).date().isoformat()
        series[d] = {"date": d, "pageviews": 0, "visitors": 0, "leads": 0}
    for d, pv, uv in pv_rows:
        key = d.date().isoformat()
        if key in series:
            series[key].update(pageviews=int(pv), visitors=int(uv))
    for d, n in lead_rows:
        key = d.date().isoformat()
        if key in series:
            series[key]["leads"] = int(n)

    async def top(col, *, where=None, limit: int = 10) -> list[dict]:
        q = (select(col.label("k"), func.count().label("n"))
             .where(ev.event == "pageview", ev.ts >= since, col != "")
             .group_by("k").order_by(func.count().desc()).limit(limit))
        if where is not None:
            q = q.where(where)
        return [{"key": k, "count": int(n)} for k, n in (await db.execute(q)).all()]

    top_pages = await top(ev.path)
    top_referrers = await top(ev.referrer_host)
    top_campaigns = [
        {"key": f"{s} / {m}" if m else s, "count": int(n)}
        for s, m, n in (await db.execute(
            select(ev.utm_source, ev.utm_medium, func.count())
            .where(ev.event == "pageview", ev.ts >= since, ev.utm_source != "")
            .group_by(ev.utm_source, ev.utm_medium).order_by(func.count().desc()).limit(10)
        )).all()
    ]
    devices = {
        k or "unknown": int(n) for k, n in (await db.execute(
            select(ev.device, func.count(func.distinct(ev.visitor_id)))
            .where(ev.event == "pageview", ev.ts >= since).group_by(ev.device)
        )).all()
    }
    src = case((MarketingLead.utm_source != "", MarketingLead.utm_source),
               else_=MarketingLead.referrer).label("src")
    lead_sources = [
        {"key": k or "direct", "count": int(n)} for k, n in (await db.execute(
            select(src, func.count())
            .where(MarketingLead.created_at >= since)
            .group_by(src).order_by(func.count().desc()).limit(8)
        )).all()
    ]

    def pct(a: int, b: int) -> float | None:
        return None if b == 0 else round(a * 100.0 / b, 1)

    return {
        "days": days,
        "since": since.isoformat(),
        "kpis": {
            "visitors": uniques, "visitors_prev": uniques_prev,
            "pageviews": pageviews, "pageviews_prev": pageviews_prev,
            "leads": leads, "leads_prev": leads_prev,
            "conversion_pct": pct(leads, uniques),
            "whatsapp_optins": consents,
            "apk_downloads": apk,
            "portal_opens": portal,
            "notify_signups": notify,
            "failed_submissions": failed,
        },
        "series": list(series.values()),
        "top_pages": top_pages,
        "top_referrers": top_referrers,
        "top_campaigns": top_campaigns,
        "lead_sources": lead_sources,
        "devices": devices,
    }


@router.get("/leads")
async def leads(
    days: int = Query(90, ge=1, le=730),
    limit: int = Query(200, ge=1, le=1000),
    _: None = Depends(_require_key),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> list[dict]:
    rows = (await db.execute(
        select(MarketingLead).where(MarketingLead.created_at >= _since(days))
        .order_by(MarketingLead.created_at.desc()).limit(limit)
    )).scalars().all()
    return [
        {
            "id": str(r.id), "created_at": r.created_at.isoformat(),
            "name": r.name, "email": r.email, "school": r.school, "phone": r.phone,
            "message": r.message, "whatsapp_consent": r.whatsapp_consent,
            "consent_at": r.consent_at.isoformat() if r.consent_at else None,
            "source_path": r.source_path, "referrer": r.referrer,
            "utm_source": r.utm_source, "utm_medium": r.utm_medium, "utm_campaign": r.utm_campaign,
            "emailed": r.emailed,
        }
        for r in rows
    ]
