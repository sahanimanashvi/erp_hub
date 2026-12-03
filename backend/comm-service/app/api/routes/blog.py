"""The skolarbot.com blog.

* Public, read-only: ``/api/blog/*`` — the sections, the published posts (a
  post dated in the future stays hidden until then) and the images they use.
  The website renders these at /blog and /blog/{slug}.

* For blog writers: ``/api/blog-admin/*`` — what skolarbot.com/blog-admin
  calls. A writer signs in with their own login, and the editor lets in only
  the logins listed in ``blog_writers`` (plus the super admin), checked on every
  request so a removed writer is out at once. Writers get nothing else: no
  portal, no school data. Drafts, publishing, sections and image uploads live
  here, and each post records which writer created it and who saved it last.

* Public: ``POST /api/blog/subscribe`` — the "Stay updated" box. Stores the
  address once, rate-limited per IP, with a honeypot field like the demo form.

* For the super admin: ``/api/blog-admin/subscribers`` — list and remove them.

* For the super admin: ``/api/blog-admin/writers`` — add and remove writers.
  Adding someone with no Skolar login creates one with the password given;
  someone who already has a login keeps their own password.
"""
from __future__ import annotations

import logging
import re
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

import httpx
from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile, status
from pydantic import BaseModel, EmailStr, Field
from skolar_common.exceptions import (
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    TooManyRequestsError,
    ValidationError,
)
from skolar_common.rbac import Principal
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_db
from app.api.routes.leads import client_ip
from app.auth_client import AuthClient
from app.models import BlogImage, BlogPost, BlogSection, BlogSubscriber, BlogWriter
from app.settings import get_settings

log = logging.getLogger("comm.blog")


@dataclass(frozen=True, slots=True)
class Writer:
    """The signed-in person using the editor."""

    user_id: uuid.UUID
    email: str
    name: str
    is_superadmin: bool


async def require_writer(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> Writer:
    """Let in a login on the writers list, or the super admin.

    Any valid token will do — a writer's plain sign-in carries no school, and a
    teacher who also writes may arrive with a school-scoped one. What decides is
    the user id, looked up on every request.
    """
    try:
        uid = uuid.UUID(str(principal.user_id))
    except ValueError as exc:
        raise ForbiddenError("This login cannot use the blog editor.") from exc
    row = await db.get(BlogWriter, uid)
    if row is not None:
        return Writer(uid, row.email, row.full_name, principal.is_superadmin)
    if principal.is_superadmin:
        return Writer(uid, principal.email or "", "", True)
    raise ForbiddenError("This login is not a blog writer. Ask the Skolar super admin to add you.")


public = APIRouter(prefix="/api/blog", tags=["blog"])
admin = APIRouter(prefix="/api/blog-admin", tags=["blog"], dependencies=[Depends(require_writer)])

_SLUG_RE = re.compile(r"[^a-z0-9]+")
_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
_MAX_IMAGE_BYTES = 3 * 1024 * 1024


def slugify(text: str) -> str:
    return _SLUG_RE.sub("-", text.lower()).strip("-")[:110]


def reading_minutes(body: str) -> int:
    words = len(re.findall(r"\w+", body))
    return max(1, round(words / 220))


def _section_json(s: BlogSection, posts: int | None = None) -> dict:
    out = {"id": str(s.id), "slug": s.slug, "name": s.name, "description": s.description, "sort_order": s.sort_order}
    if posts is not None:
        out["posts"] = posts
    return out


def _post_json(p: BlogPost, sections: dict[uuid.UUID, BlogSection], *, body: bool) -> dict:
    s = sections.get(p.section_id) if p.section_id else None
    out = {
        "id": str(p.id), "slug": p.slug, "title": p.title, "excerpt": p.excerpt,
        "section": _section_json(s) if s else None,
        "cover_image": p.cover_image, "author_name": p.author_name, "author_role": p.author_role,
        "tags": p.tags or [], "status": p.status, "featured": p.featured,
        "published_at": p.published_at.isoformat() if p.published_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
        "reading_minutes": reading_minutes(p.body),
    }
    if body:
        out["body"] = p.body
    return out


def _admin_post_json(p: BlogPost, sections: dict[uuid.UUID, BlogSection], *, body: bool) -> dict:
    """The editor's view of a post: the public fields plus who wrote it. Never
    sent to readers — the emails are the writers', not the byline."""
    out = _post_json(p, sections, body=body)
    out["created_by_email"] = p.created_by_email or None
    out["updated_by_email"] = p.updated_by_email or None
    return out


async def _sections(db: AsyncSession) -> dict[uuid.UUID, BlogSection]:
    rows = (await db.execute(select(BlogSection))).scalars().all()
    return {s.id: s for s in rows}


def _live():
    """A post readers can see: published, and its date has come."""
    return (BlogPost.status == "published") & (BlogPost.published_at <= func.now())


# ------------------------------------------------------------------ public

@public.get("/sections")
async def list_sections(db: AsyncSession = Depends(get_db, scope="function")) -> list[dict]:
    counts = dict((await db.execute(
        select(BlogPost.section_id, func.count()).where(_live()).group_by(BlogPost.section_id)
    )).all())
    rows = (await db.execute(select(BlogSection).order_by(BlogSection.sort_order, BlogSection.name))).scalars().all()
    return [_section_json(s, counts.get(s.id, 0)) for s in rows]


@public.get("/posts")
async def list_posts(
    section: str = Query("", max_length=80),
    q: str = Query("", max_length=100),
    tag: str = Query("", max_length=40),
    limit: int = Query(24, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> dict:
    sections = await _sections(db)
    stmt = select(BlogPost).where(_live())
    if section:
        sid = next((s.id for s in sections.values() if s.slug == section), None)
        if sid is None:
            return {"total": 0, "items": []}
        stmt = stmt.where(BlogPost.section_id == sid)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(BlogPost.title.ilike(like), BlogPost.excerpt.ilike(like), BlogPost.body.ilike(like)))
    if tag.strip():
        stmt = stmt.where(BlogPost.tags.contains([tag.strip()]))
    total = int((await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one())
    rows = (await db.execute(
        stmt.order_by(BlogPost.featured.desc(), BlogPost.published_at.desc()).limit(limit).offset(offset)
    )).scalars().all()
    return {"total": total, "items": [_post_json(p, sections, body=False) for p in rows]}


@public.get("/posts/{slug}")
async def get_post(slug: str, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    p = (await db.execute(select(BlogPost).where(BlogPost.slug == slug, _live()))).scalar_one_or_none()
    if p is None:
        raise NotFoundError("Post not found")
    sections = await _sections(db)
    related_q = select(BlogPost).where(_live(), BlogPost.id != p.id)
    if p.section_id:
        related_q = related_q.order_by((BlogPost.section_id == p.section_id).desc(), BlogPost.published_at.desc())
    else:
        related_q = related_q.order_by(BlogPost.published_at.desc())
    related = (await db.execute(related_q.limit(3))).scalars().all()
    out = _post_json(p, sections, body=True)
    out["related"] = [_post_json(r, sections, body=False) for r in related]
    return out


@public.get("/images/{image_id}")
async def get_image(image_id: uuid.UUID, db: AsyncSession = Depends(get_db, scope="function")) -> Response:
    img = await db.get(BlogImage, image_id)
    if img is None:
        raise NotFoundError("Image not found")
    # An id is never reused for different bytes, so the browser may keep it.
    return Response(content=img.data, media_type=img.content_type,
                    headers={"Cache-Control": "public, max-age=31536000, immutable"})


class SubscribeIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    source_path: str = Field(default="", max_length=300)
    # Honeypot: hidden from people, filled in by bots.
    website: str = Field(default="", max_length=200)


_SUBSCRIBE_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_SUBSCRIBE_WINDOW_SECONDS = 3600
_SUBSCRIBE_MAX_PER_WINDOW = 10
_subscribe_hits: dict[str, list[float]] = {}


def _subscribe_throttled(ip: str) -> bool:
    now = time.time()
    hits = [t for t in _subscribe_hits.get(ip, []) if now - t < _SUBSCRIBE_WINDOW_SECONDS]
    _subscribe_hits[ip] = hits
    if len(hits) >= _SUBSCRIBE_MAX_PER_WINDOW:
        return True
    hits.append(now)
    return False


@public.post("/subscribe", status_code=status.HTTP_201_CREATED)
async def subscribe(body: SubscribeIn, request: Request, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    """Keep an address for blog updates. The same answer whether it was new or
    already there, so the box cannot be used to test who has subscribed."""
    if body.website.strip():
        return {"ok": True}
    email = body.email.strip().lower()
    if not _SUBSCRIBE_EMAIL_RE.match(email):
        raise ValidationError("Please enter a valid email address.")
    if _subscribe_throttled(client_ip(request)):
        raise TooManyRequestsError("Too many requests. Please try again later.")
    exists = (await db.execute(select(BlogSubscriber.id).where(BlogSubscriber.email == email))).scalar_one_or_none()
    if exists is None:
        db.add(BlogSubscriber(id=uuid.uuid4(), email=email, source_path=body.source_path.strip()[:300]))
        await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ admin

class SectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    slug: str = Field(default="", max_length=80)
    description: str = Field(default="", max_length=300)
    sort_order: int = 0


class PostIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    slug: str = Field(default="", max_length=120)
    excerpt: str = Field(default="", max_length=400)
    body: str = Field(default="", max_length=200_000)
    section_id: uuid.UUID | None = None
    cover_image: str = Field(default="", max_length=500)
    author_name: str = Field(default="", max_length=120)
    author_role: str = Field(default="", max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=12)
    status: str = Field(default="draft", pattern="^(draft|published)$")
    featured: bool = False
    published_at: datetime | None = None


async def _unique_slug(db: AsyncSession, model, wanted: str, own_id: uuid.UUID | None) -> str:
    stmt = select(model.id).where(model.slug == wanted)
    taken = (await db.execute(stmt)).scalar_one_or_none()
    if taken is not None and taken != own_id:
        raise ConflictError(f'The address "{wanted}" is already used by another one. Pick a different slug.')
    return wanted


@admin.get("/me")
async def me(writer: Writer = Depends(require_writer)) -> dict:
    """Who is signed in to the editor, and whether they may manage writers."""
    return {"email": writer.email, "full_name": writer.name, "is_superadmin": writer.is_superadmin}


@admin.get("/sections")
async def admin_sections(db: AsyncSession = Depends(get_db, scope="function")) -> list[dict]:
    counts = dict((await db.execute(
        select(BlogPost.section_id, func.count()).group_by(BlogPost.section_id)
    )).all())
    rows = (await db.execute(select(BlogSection).order_by(BlogSection.sort_order, BlogSection.name))).scalars().all()
    return [_section_json(s, counts.get(s.id, 0)) for s in rows]


@admin.post("/sections", status_code=status.HTTP_201_CREATED)
async def create_section(body: SectionIn, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    slug = slugify(body.slug or body.name)
    if not slug:
        raise ValidationError("The section needs a name made of letters or numbers.")
    await _unique_slug(db, BlogSection, slug, None)
    s = BlogSection(name=body.name.strip(), slug=slug, description=body.description.strip(), sort_order=body.sort_order)
    db.add(s)
    await db.commit()
    return _section_json(s, 0)


@admin.put("/sections/{section_id}")
async def update_section(section_id: uuid.UUID, body: SectionIn,
                         db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    s = await db.get(BlogSection, section_id)
    if s is None:
        raise NotFoundError("Section not found")
    slug = slugify(body.slug or body.name)
    if not slug:
        raise ValidationError("The section needs a name made of letters or numbers.")
    await _unique_slug(db, BlogSection, slug, s.id)
    s.name, s.slug, s.description, s.sort_order = body.name.strip(), slug, body.description.strip(), body.sort_order
    out = _section_json(s)
    await db.commit()
    return out


@admin.delete("/sections/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_section(section_id: uuid.UUID, db: AsyncSession = Depends(get_db, scope="function")) -> Response:
    s = await db.get(BlogSection, section_id)
    if s is None:
        raise NotFoundError("Section not found")
    used = int((await db.execute(select(func.count()).where(BlogPost.section_id == section_id))).scalar_one())
    if used:
        raise ConflictError(f"{used} post(s) are in this section. Move them to another section first.")
    await db.delete(s)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin.get("/posts")
async def admin_posts(db: AsyncSession = Depends(get_db, scope="function")) -> list[dict]:
    sections = await _sections(db)
    rows = (await db.execute(select(BlogPost).order_by(BlogPost.updated_at.desc()))).scalars().all()
    return [_admin_post_json(p, sections, body=False) for p in rows]


@admin.get("/posts/{post_id}")
async def admin_post(post_id: uuid.UUID, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    p = await db.get(BlogPost, post_id)
    if p is None:
        raise NotFoundError("Post not found")
    return _admin_post_json(p, await _sections(db), body=True)


async def _apply(db: AsyncSession, p: BlogPost, body: PostIn, writer: Writer) -> None:
    slug = slugify(body.slug or body.title)
    if not slug:
        raise ValidationError("The title needs letters or numbers to make the post's address.")
    await _unique_slug(db, BlogPost, slug, p.id)
    if body.section_id and await db.get(BlogSection, body.section_id) is None:
        raise ValidationError("That section no longer exists.")
    if body.status == "published" and not body.body.strip():
        raise ValidationError("A post needs some text before it can be published.")
    p.title, p.slug, p.excerpt, p.body = body.title.strip(), slug, body.excerpt.strip(), body.body
    p.section_id = body.section_id
    p.cover_image = body.cover_image.strip()
    # No byline typed: the post is signed by the writer who saved it.
    p.author_name, p.author_role = (body.author_name.strip() or writer.name), body.author_role.strip()
    p.tags = list(dict.fromkeys(t.strip()[:40] for t in body.tags if t.strip()))
    p.featured = body.featured
    p.status = body.status
    if body.published_at is not None:
        p.published_at = body.published_at
    elif body.status == "published" and p.published_at is None:
        p.published_at = datetime.now(UTC)
    p.updated_by, p.updated_by_email = writer.user_id, writer.email


@admin.post("/posts", status_code=status.HTTP_201_CREATED)
async def create_post(body: PostIn, writer: Writer = Depends(require_writer),
                      db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    p = BlogPost(id=uuid.uuid4(), created_by=writer.user_id, created_by_email=writer.email)
    await _apply(db, p, body, writer)
    db.add(p)
    await db.flush()
    await db.refresh(p)
    out = _admin_post_json(p, await _sections(db), body=True)
    await db.commit()
    return out


@admin.put("/posts/{post_id}")
async def update_post(post_id: uuid.UUID, body: PostIn, writer: Writer = Depends(require_writer),
                      db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    p = await db.get(BlogPost, post_id)
    if p is None:
        raise NotFoundError("Post not found")
    await _apply(db, p, body, writer)
    await db.flush()
    await db.refresh(p)
    out = _admin_post_json(p, await _sections(db), body=True)
    await db.commit()
    return out


@admin.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_post(post_id: uuid.UUID, db: AsyncSession = Depends(get_db, scope="function")) -> Response:
    p = await db.get(BlogPost, post_id)
    if p is None:
        raise NotFoundError("Post not found")
    await db.delete(p)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin.post("/images", status_code=status.HTTP_201_CREATED)
async def upload_image(file: UploadFile = File(...), db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    ctype = (file.content_type or "").lower()
    if ctype not in _IMAGE_TYPES:
        raise ValidationError("Upload a JPEG, PNG, WebP or GIF image.")
    data = await file.read(_MAX_IMAGE_BYTES + 1)
    if len(data) > _MAX_IMAGE_BYTES:
        raise ValidationError("The image is larger than 3 MB.")
    img = BlogImage(id=uuid.uuid4(), content_type=ctype, data=data)
    db.add(img)
    await db.commit()
    return {"id": str(img.id), "url": f"/api/blog/images/{img.id}"}


# ------------------------------------------------------------------ writers (super admin)

class WriterIn(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=120)
    # Only used when the email has no Skolar login yet; an existing login keeps its own.
    password: str = Field(default="", max_length=128)


class _AuthUnavailable(AppError):
    status_code = status.HTTP_502_BAD_GATEWAY
    code = "auth_unavailable"


def _only_superadmin(writer: Writer) -> None:
    if not writer.is_superadmin:
        raise ForbiddenError("Only the super admin can add or remove blog writers.")


def _writer_json(w: BlogWriter, posts: int = 0) -> dict:
    return {
        "user_id": str(w.user_id), "email": w.email, "full_name": w.full_name, "added_by": w.added_by or None,
        "created_at": w.created_at.isoformat() if w.created_at else None, "posts": posts,
    }


@admin.get("/writers")
async def list_writers(writer: Writer = Depends(require_writer),
                       db: AsyncSession = Depends(get_db, scope="function")) -> list[dict]:
    _only_superadmin(writer)
    counts = dict((await db.execute(
        select(BlogPost.created_by, func.count()).where(BlogPost.created_by.is_not(None)).group_by(BlogPost.created_by)
    )).all())
    rows = (await db.execute(select(BlogWriter).order_by(BlogWriter.created_at))).scalars().all()
    return [_writer_json(w, counts.get(w.user_id, 0)) for w in rows]


@admin.post("/writers", status_code=status.HTTP_201_CREATED)
async def add_writer(body: WriterIn, writer: Writer = Depends(require_writer),
                     db: AsyncSession = Depends(get_db, scope="function")) -> dict:
    """Let a login into the editor, creating the login first if there is none."""
    _only_superadmin(writer)
    email = body.email.strip()
    name = body.full_name.strip()
    auth = AuthClient(get_settings())
    try:
        found = await auth.find_user(email)
        if found is None:
            if len(body.password) < 8:
                raise ValidationError(
                    "There is no Skolar login for this email yet. Set a password of at least 8 characters for it.")
            found = await auth.create_user(email=email, password=body.password, full_name=name)
            existed = False
        else:
            existed = True
    except httpx.HTTPError as exc:
        log.warning("blog writer: auth-service call failed for %s: %s", email, exc)
        raise _AuthUnavailable("Could not reach the sign-in service. Try again in a minute.") from exc
    uid = uuid.UUID(str(found["id"]))
    if await db.get(BlogWriter, uid) is not None:
        raise ConflictError(f"{email} is already a blog writer.")
    w = BlogWriter(user_id=uid, email=found.get("email") or email, full_name=name, added_by=writer.email)
    db.add(w)
    await db.flush()
    await db.refresh(w)
    out = _writer_json(w)
    out["existing_login"] = existed
    await db.commit()
    return out


@admin.delete("/writers/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_writer(user_id: uuid.UUID, writer: Writer = Depends(require_writer),
                        db: AsyncSession = Depends(get_db, scope="function")) -> Response:
    """Take a login out of the editor. Their login and their posts stay."""
    _only_superadmin(writer)
    w = await db.get(BlogWriter, user_id)
    if w is None:
        raise NotFoundError("That person is not a blog writer.")
    await db.delete(w)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------ subscribers (super admin)

@admin.get("/subscribers")
async def list_subscribers(writer: Writer = Depends(require_writer),
                           db: AsyncSession = Depends(get_db, scope="function")) -> list[dict]:
    if not writer.is_superadmin:
        raise ForbiddenError("Only the super admin can see blog subscribers.")
    rows = (await db.execute(select(BlogSubscriber).order_by(BlogSubscriber.created_at.desc()))).scalars().all()
    return [
        {"id": str(r.id), "email": r.email, "source_path": r.source_path or None,
         "created_at": r.created_at.isoformat() if r.created_at else None}
        for r in rows
    ]


@admin.delete("/subscribers/{subscriber_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_subscriber(subscriber_id: uuid.UUID, writer: Writer = Depends(require_writer),
                            db: AsyncSession = Depends(get_db, scope="function")) -> Response:
    """For someone who asks to be taken off the list."""
    if not writer.is_superadmin:
        raise ForbiddenError("Only the super admin can remove blog subscribers.")
    r = await db.get(BlogSubscriber, subscriber_id)
    if r is None:
        raise NotFoundError("That address is not subscribed.")
    await db.delete(r)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
