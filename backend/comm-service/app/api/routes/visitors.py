"""Two small public forms, and the marketing page's view of what they collect.

* ``POST /api/marketing/portal-visitors`` — the pop-up on every portal page
  (/app, /staff, /student, /parent, /super-admin) asking a visitor who they
  are: name, email or phone, and principal / teacher / parent / other, so we
  know who is looking round the portals. Not the public site.

* ``POST /api/blog/exit-feedback`` — the form that opens when a reader goes
  back from a blog post, asking why they are leaving.

Both are public (the visitor may have no account), rate-limited per IP and
carry the same honeypot field as the demo form. A bot that fills the honeypot
gets ``{"ok": true}`` and nothing is stored.

* ``GET /api/marketing/portal-visitors`` and ``/blog-exits`` — the two lists on
  skolarbot.com/admin, behind the marketing access key like the leads.
"""
from __future__ import annotations

import re
import time
import uuid

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import TooManyRequestsError, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.api.routes.leads import client_ip
from app.api.routes.marketing import _require_key, _since
from app.models import BlogExitFeedback, PortalVisitor

marketing = APIRouter(prefix="/api/marketing", tags=["marketing"])
blog = APIRouter(prefix="/api/blog", tags=["blog"])

PORTALS = {"principal", "staff", "student", "parent", "super-admin"}

# "I am a ..." in the portal pop-up. The website shows the same list
# (components/visitors/PortalEmailPrompt.tsx); change both together.
VISITOR_ROLES = {
    "principal": "Principal", "teacher": "Teacher", "parent": "Parent", "other": "Other",
}

# The choices in the blog's "Why are you leaving?" form. The website shows the
# same list (components/blog/ExitFeedback.tsx); change both together.
EXIT_REASONS = {
    "found_it": "I found what I needed",
    "not_relevant": "It wasn't what I was looking for",
    "too_long": "It was too long or hard to follow",
    "need_more": "I wanted more detail or examples",
    "later": "I'll come back to it later",
    "other": "Something else",
}

# A name, an @, a domain and a real ending (".com", ".in"): "abc@gmail" or
# "a@b.c" are typos, not addresses. The pop-up checks the same before sending
# (website components/visitors/PortalEmailPrompt.tsx).
_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
# 10 digits, optionally after +91 / 91 / 0; spaces and dashes are dropped first.
_PHONE_RE = re.compile(r"^(?:\+?91|0)?([6-9]\d{9})$")
_WINDOW_SECONDS = 3600
_MAX_PER_WINDOW = 20
_hits: dict[str, list[float]] = {}


def _throttled(kind: str, ip: str) -> bool:
    now = time.time()
    key = f"{kind}:{ip}"
    hits = [t for t in _hits.get(key, []) if now - t < _WINDOW_SECONDS]
    if len(hits) >= _MAX_PER_WINDOW:
        _hits[key] = hits
        return True
    hits.append(now)
    _hits[key] = hits
    if len(_hits) > 5000:  # forget the quiet ones rather than grow forever
        for k in [k for k, v in _hits.items() if not v or now - v[-1] > _WINDOW_SECONDS]:
            _hits.pop(k, None)
    return False


class PortalVisitorIn(BaseModel):
    name: str = Field(default="", max_length=120)
    # One of the two is required (checked below).
    email: str = Field(default="", max_length=254)
    phone: str = Field(default="", max_length=20)
    role: str = Field(default="", max_length=20)
    portal: str = Field(min_length=1, max_length=20)
    path: str = Field(default="", max_length=300)
    visitor_id: str = Field(default="", max_length=64)
    # Honeypot: hidden from people, filled in by bots.
    website: str = Field(default="", max_length=200)


@marketing.post("/portal-visitors", status_code=status.HTTP_201_CREATED)
async def add_portal_visitor(body: PortalVisitorIn, request: Request,
                             db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    if body.website.strip():
        return {"ok": True}
    name = " ".join(body.name.split())
    if not name:
        raise ValidationError("Please enter your name.")
    email = body.email.strip().lower()
    phone = re.sub(r"[\s-]", "", body.phone)
    if not email and not phone:
        raise ValidationError("Please enter your email or phone number.")
    if email and not _EMAIL_RE.match(email):
        raise ValidationError("Please enter a valid email address.")
    if phone:
        m = _PHONE_RE.match(phone)
        if not m:
            raise ValidationError("Please enter a valid 10-digit phone number.")
        phone = m.group(1)
    role = body.role.strip().lower()
    if role not in VISITOR_ROLES:
        raise ValidationError("Please choose who you are.")
    portal = body.portal.strip().lower()
    if portal not in PORTALS:
        raise ValidationError("Unknown portal.")
    if _throttled("portal", client_ip(request)):
        raise TooManyRequestsError("Too many requests. Please try again later.")
    db.add(PortalVisitor(id=uuid.uuid4(), name=name, email=email, phone=phone, role=role,
                         portal=portal,
                         path=body.path.strip()[:300], visitor_id=body.visitor_id.strip()[:64]))
    await db.commit()
    return {"ok": True}


class BlogExitIn(BaseModel):
    slug: str = Field(default="", max_length=120)
    reason: str = Field(min_length=1, max_length=32)
    detail: str = Field(default="", max_length=1000)
    visitor_id: str = Field(default="", max_length=64)
    website: str = Field(default="", max_length=200)


@blog.post("/exit-feedback", status_code=status.HTTP_201_CREATED)
async def add_blog_exit(body: BlogExitIn, request: Request,
                        db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    if body.website.strip():
        return {"ok": True}
    reason = body.reason.strip()
    if reason not in EXIT_REASONS:
        raise ValidationError("Please pick a reason.")
    detail = body.detail.strip()
    if reason == "other" and not detail:
        raise ValidationError("Please tell us the reason.")
    if _throttled("blog-exit", client_ip(request)):
        raise TooManyRequestsError("Too many requests. Please try again later.")
    db.add(BlogExitFeedback(id=uuid.uuid4(), post_slug=body.slug.strip()[:120], reason=reason,
                            detail=detail[:1000], visitor_id=body.visitor_id.strip()[:64]))
    await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ marketing page

@marketing.get("/portal-visitors")
async def list_portal_visitors(
    days: int = Query(90, ge=1, le=730),
    limit: int = Query(500, ge=1, le=2000),
    _: None = Depends(_require_key),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> list[dict]:
    rows = (await db.execute(
        select(PortalVisitor).where(PortalVisitor.created_at >= _since(days))
        .order_by(PortalVisitor.created_at.desc()).limit(limit)
    )).scalars().all()
    return [
        {"id": str(r.id), "created_at": r.created_at.isoformat(), "name": r.name,
         "email": r.email, "phone": r.phone, "role": r.role,
         "role_label": VISITOR_ROLES.get(r.role, r.role), "portal": r.portal, "path": r.path}
        for r in rows
    ]


@marketing.get("/blog-exits")
async def list_blog_exits(
    days: int = Query(90, ge=1, le=730),
    limit: int = Query(500, ge=1, le=2000),
    _: None = Depends(_require_key),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> dict:
    since = _since(days)
    rows = (await db.execute(
        select(BlogExitFeedback).where(BlogExitFeedback.created_at >= since)
        .order_by(BlogExitFeedback.created_at.desc()).limit(limit)
    )).scalars().all()
    counts = dict((await db.execute(
        select(BlogExitFeedback.reason, func.count())
        .where(BlogExitFeedback.created_at >= since).group_by(BlogExitFeedback.reason)
    )).all())
    return {
        "reasons": [
            {"key": k, "label": label, "count": int(counts.get(k, 0))}
            for k, label in EXIT_REASONS.items()
        ],
        "items": [
            {"id": str(r.id), "created_at": r.created_at.isoformat(), "slug": r.post_slug,
             "reason": r.reason, "reason_label": EXIT_REASONS.get(r.reason, r.reason),
             "detail": r.detail}
            for r in rows
        ],
    }
