"""School website CMS — the principal's editor, and the public renderer's feed.

Two audiences behind one module, and the split matters:

* ``/api/erp/site/*``      authenticated principal. Reads and writes **draft**
                           content through RLS, scoped to their active school.
* ``/api/erp/site/public/*`` anonymous. The renderer at ``<slug>.skolarbot.com``
                           calls this. It resolves the school from the slug
                           itself — there is no token to carry a school_id — so
                           it uses ``get_public_db`` (RLS bypassed) and is
                           hard-limited to ``published_content``.

The public half is the one to be careful with. It has no authentication by
design, so every route in it must (a) resolve the school explicitly from the
slug, (b) refuse anything not ``status='active'``, and (c) never return a
``content`` column — only ``published_content``. Returning the draft would leak
unpublished edits to the internet.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import re
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Response, status
from skolar_common import sites, storage
from skolar_common.exceptions import (
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
)
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.reserved import RESERVED_PAGE_SLUGS, is_reserved_page_slug
from skolar_common.security import TokenError, create_token, decode_token
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import site_sections, site_templates
from app.api.deps import active_school_id, get_public_db, get_tenant_db, require
from app.models import SiteMedia, SitePage, SiteSettings
from app.schemas import (
    PublicNavItem,
    PublicPageOut,
    PublicSiteOut,
    SiteMediaIn,
    SiteMediaOut,
    SitePageIn,
    SitePageOut,
    SitePageUpdate,
    SiteSectionType,
    SiteSettingsIn,
    SiteSettingsOut,
    SiteTemplateOut,
)
from app.settings import get_settings
from app.site_sections import SECTION_KEYS, SECTION_SLOTS
from app.site_templates import TEMPLATE_KEYS

router = APIRouter(prefix="/api/erp/site", tags=["site"])

_read = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)
_settings = get_settings()


def _assert_may_write_code(principal: Principal) -> None:
    """The site's own script, stylesheet and hand-written page HTML are the
    principal's to write, not ERP_MANAGE's.

    They run unescaped on the school's website (components/CustomPage.tsx), and
    the editor frames that website on the portal's own origin (frontend/website
    next.config.mjs ``schoolSiteRewrites``), where the sign-in tokens are kept.
    Whoever saves them can therefore run script in the principal's session.
    ERP_MANAGE comes with every office module a designation can tick (a
    transport clerk holds it; skolar_common/module_access.py), so this follows
    the principal's role, as setup.py's ``_PRINCIPAL_ONLY_SETTINGS`` does. The
    rest of the site (template, words, colours, pages built from blocks) stays
    with ERP_MANAGE.
    """
    if principal.role not in (Role.PRINCIPAL, Role.SUPERADMIN):
        raise ForbiddenError("Only the principal can change the site's own HTML, CSS or JavaScript.")


# ---------------------------------------------------------------------------
# Template catalogue
#
# Lives in app/site_templates.py — the list, and the content schema each template
# edits, transcribed from the data-cms annotations on the designer's source HTML
# (web-templates/theme-*.html). Static on purpose: a template is also React code
# in the renderer, so a row here with no component would offer a template that
# cannot render. The catalogue is the contract between the two apps.
# ---------------------------------------------------------------------------
_TEMPLATE_KEYS = TEMPLATE_KEYS


@router.get("/templates", response_model=list[SiteTemplateOut])
async def list_templates(_: Principal = Depends(_read)) -> list[SiteTemplateOut]:
    """Gallery listing — no field schema, so opening the gallery stays light."""
    return [SiteTemplateOut(**t) for t in site_templates.summary()]


@router.get("/templates/{key}")
async def template_detail(key: str, _: Principal = Depends(_read)) -> dict:
    """One template with its full editing schema. The CMS builds its form from
    this rather than hardcoding fields per template, so adding a field is a
    change to the catalogue alone."""
    template = site_templates.detail(key)
    if template is None:
        raise NotFoundError(f"Unknown template '{key}'")
    return template


@router.get("/sections", response_model=list[SiteSectionType])
async def list_section_types(_: Principal = Depends(_read)) -> list[SiteSectionType]:
    """The palette the page builder offers. Static for the same reason the
    template catalogue is: each key has a renderer in the school-site app, and a
    palette entry with no renderer is a block that drops onto a page and shows
    nothing."""
    return [SiteSectionType(**s) for s in site_sections.catalogue()]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _clean_sections(raw: list) -> list[dict]:
    """Validate an incoming section list.

    Unknown types are dropped rather than rejected: a page saved by a newer build
    that offered a section this one does not have should still save, minus the
    block it cannot render, instead of failing every subsequent edit. Duplicate
    ids are also dropped — the builder keys its drag state on id, and two rows
    sharing one would reorder unpredictably.

    Slotted blocks (the hero) are held to one per page and hoisted to the front.
    The palette greys out and the canvas refuses the drop, but neither is a
    guarantee — an older tab, a replayed request or a direct API call all reach
    here instead. Extra ones are dropped on the same principle as the rest of
    this function: normalise and save, rather than fail the edit and leave the
    principal unable to save anything at all.
    """
    seen: set[str] = set()
    out: list[dict] = []
    slotted: dict[str, dict] = {}
    for item in raw:
        data = item if isinstance(item, dict) else item.model_dump()
        if data.get("type") not in SECTION_KEYS:
            continue
        sid = str(data.get("id") or "")
        if not sid or sid in seen:
            continue
        seen.add(sid)
        block = {
            "id": sid,
            "type": data["type"],
            "content": data.get("content") or {},
            "visible": bool(data.get("visible", True)),
        }
        slot = SECTION_SLOTS.get(block["type"])
        if slot:
            # First one wins, so a stray duplicate never displaces the hero the
            # principal has actually been writing.
            if slot in slotted:
                continue
            slotted[slot] = block
            continue
        out.append(block)
    # Pinned to the front, in the catalogue's own slot order.
    return [slotted[k] for k in SECTION_SLOTS.values() if k in slotted] + out


async def _get_or_create_settings(db: AsyncSession, school_id: str) -> SiteSettings:
    """A school's settings row is created lazily on first visit to the module,
    so no backfill is needed for schools that existed before this feature."""
    row = (await db.execute(
        select(SiteSettings).where(SiteSettings.school_id == school_id)
    )).scalar_one_or_none()
    if row is None:
        row = SiteSettings(school_id=school_id)
        db.add(row)
        await db.flush()
    return row


def _dirty(draft: dict | None, published: dict | None) -> bool:
    """Draft differs from what the public site serves. ``published is None``
    means never published, which counts as dirty only if there is a draft."""
    if published is None:
        return bool(draft)
    return (draft or {}) != published


async def _page_paths(db: AsyncSession, school_id: str) -> dict[str, str]:
    """Map page id -> full public path. One query, assembled in Python: the tree
    is one level deep and a few dozen rows, so a recursive CTE would cost more
    to read than it saves."""
    rows = list((await db.execute(
        select(SitePage.id, SitePage.parent_id, SitePage.slug, SitePage.is_home)
        .where(SitePage.school_id == school_id)
    )).all())
    by_id = {str(r.id): r for r in rows}
    paths: dict[str, str] = {}
    for pid, r in by_id.items():
        if r.is_home:
            paths[pid] = ""          # the home page answers "/"
            continue
        parent = by_id.get(str(r.parent_id)) if r.parent_id else None
        paths[pid] = f"{parent.slug}/{r.slug}" if parent and not parent.is_home else r.slug
    return paths


def _settings_out(row: SiteSettings) -> SiteSettingsOut:
    """Site settings, with the shared stylesheet counted as content.

    The stylesheet and script are site-wide the way `content` is, so a change to
    either has to light up "unpublished changes" — a restyle nobody could
    publish because the button stayed grey would be a silent failure.
    """
    return SiteSettingsOut(
        school_id=str(row.school_id), template_key=row.template_key,
        theme=row.theme or {}, content=row.content or {},
        custom_css=row.custom_css, custom_js=row.custom_js,
        status=row.status, published_at=row.published_at,
        has_unpublished_changes=(
            _dirty(row.content, row.published_content)
            or (row.custom_css or "") != (row.published_custom_css or "")
            or (row.custom_js or "") != (row.published_custom_js or "")
        ),
    )


def _page_out(row: SitePage, path: str, *, meta_only: bool = False) -> SitePageOut:
    """One page row. ``meta_only`` drops the documents and keeps the facts about
    them — see the note on ``list_pages`` for why that matters."""
    return SitePageOut(
        id=str(row.id),
        parent_id=str(row.parent_id) if row.parent_id else None,
        slug=row.slug,
        title=row.title,
        nav_label=row.nav_label,
        is_home=row.is_home,
        show_in_nav=row.show_in_nav,
        sort_order=row.sort_order,
        status=row.status,
        content={} if meta_only else (row.content or {}),
        sections=[] if meta_only else (row.sections or []),
        html=None if meta_only else row.html,
        # Always present, whichever form this is: "has this page been written,
        # and how long is it" is the question nearly every caller of the listing
        # was loading the whole document to answer.
        written=bool((row.html or "").strip()),
        html_length=len(row.html or ""),
        section_count=len(row.sections or []),
        seo={} if meta_only else (row.seo or {}),
        path=path,
        # A page is dirty if either its content or its layout has moved — a
        # reordered page with untouched text is still an unpublished change.
        has_unpublished_changes=(
            _dirty(row.content, row.published_content)
            or (row.sections or []) != (row.published_sections or [])
            or (row.html or "") != (row.published_html or "")
        ),
        updated_at=row.updated_at,
    )


def _check_slug(slug: str) -> str:
    """Reject slugs that would collide with the renderer's own routes.

    A page slugged ``api`` saves fine and then never renders — in the Next.js App
    Router a static route beats a dynamic one, so ``/api/*`` wins over the
    catch-all. The editor must refuse it at write time; there is no constraint
    that can, because the conflicting routes live in a different app.
    """
    slug = slug.strip().lower()
    if is_reserved_page_slug(slug):
        raise AppError(
            f"'/{slug}' is reserved by the platform. "
            f"Reserved addresses: {', '.join(sorted(RESERVED_PAGE_SLUGS))}."
        )
    return slug


def _merge_doc(old: dict | None, sent: dict) -> dict:
    """``sent`` over ``old``; a key sent as None is dropped."""
    out = dict(old or {})
    for k, v in sent.items():
        if v is None:
            out.pop(k, None)
        else:
            out[k] = v
    return out


# ---------------------------------------------------------------------------
# Settings (authenticated)
# ---------------------------------------------------------------------------
@router.get("/settings", response_model=SiteSettingsOut)
async def get_settings_(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SiteSettingsOut:
    row = await _get_or_create_settings(db, active_school_id(principal))
    out = _settings_out(row)
    await db.commit()
    return out


_SITE_PHONE = re.compile(r"\+?[0-9][0-9 -]{8,14}[0-9]")
_SITE_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}")


def check_contact(content: dict) -> None:
    """Site Settings' phone and e-mail are a phone number and an address
    (Principal BUG-135): words in the phone box and an e-mail with no @ were
    saved and printed in the site's footer. Lengths are capped too."""
    phone = str(content.get("phone") or "").strip()
    if phone and (not _SITE_PHONE.fullmatch(phone) or not 10 <= len(re.sub(r"\D", "", phone)) <= 13):
        raise AppError("Enter the phone as a number of 10 to 13 digits, e.g. 9876543210 or +91 522 4001900.")
    email = str(content.get("email") or "").strip()
    if email and (len(email) > 120 or not _SITE_EMAIL.fullmatch(email)):
        raise AppError("Enter a full e-mail address, like office@school.in.")
    for key, cap in (("tagline", 160), ("address", 300), ("logo_url", 500)):
        if len(str(content.get(key) or "")) > cap:
            raise AppError(f"The {key.replace('_', ' ')} is too long ({cap} characters at most).")


@router.put("/settings", response_model=SiteSettingsOut)
async def update_settings(
    body: SiteSettingsIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SiteSettingsOut:
    if body.custom_css is not None or body.custom_js is not None:
        _assert_may_write_code(principal)
    row = await _get_or_create_settings(db, active_school_id(principal))
    if body.template_key is not None:
        if body.template_key not in _TEMPLATE_KEYS:
            raise AppError(
                f"Unknown template '{body.template_key}'. "
                f"Choose one of: {', '.join(sorted(_TEMPLATE_KEYS))}."
            )
        row.template_key = body.template_key
    # Merged key by key, not replaced. Several screens write here — Site
    # Settings (tagline, contact, colours), Flash News (flash_news), the
    # template fields — and each sends only its own keys, so replacing the
    # document meant saving Site Settings deleted the flash news and every
    # template field. A key sent as null is removed.
    if body.theme is not None:
        row.theme = _merge_doc(row.theme, body.theme)
    if body.content is not None:
        check_contact(body.content)
        row.content = _merge_doc(row.content, body.content)
    if body.custom_css is not None:
        row.custom_css = body.custom_css
    if body.custom_js is not None:
        row.custom_js = body.custom_js
    await db.flush()
    out = _settings_out(row)
    await db.commit()
    return out


# ---------------------------------------------------------------------------
# Pages (authenticated)
# ---------------------------------------------------------------------------
@router.get("/pages", response_model=list[SitePageOut])
async def list_pages(
    fields: str = "",
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[SitePageOut]:
    """Every page. ``fields=meta`` omits the documents themselves.

    A written site holds tens of kilobytes per page, and this endpoint is the
    one everything asks first: the assistant resolves a path through it before
    every single tool call, and the editor refetches it after every write during
    a build. Sending fifteen complete HTML documents to answer "what pages are
    there?" is most of a megabyte, hundreds of times over the course of one
    build. ``written`` and ``html_length`` are on every row either way, so a
    meta listing still answers the question the callers actually had.
    """
    school_id = active_school_id(principal)
    paths = await _page_paths(db, school_id)
    rows = list((await db.execute(
        select(SitePage).where(SitePage.school_id == school_id)
        .order_by(SitePage.sort_order, SitePage.title)
    )).scalars())
    meta_only = fields.strip().lower() == "meta"
    return [_page_out(r, paths.get(str(r.id), r.slug), meta_only=meta_only) for r in rows]


@router.post("/pages", response_model=SitePageOut, status_code=status.HTTP_201_CREATED)
async def create_page(
    body: SitePageIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SitePageOut:
    school_id = active_school_id(principal)
    slug = _check_slug(body.slug)

    # Only one home page per school. A partial unique index enforces it too, but
    # catching it here turns a 500 into a sentence the principal can act on.
    if body.is_home:
        existing_home = (await db.execute(
            select(SitePage.id).where(
                SitePage.school_id == school_id, SitePage.is_home.is_(True)
            )
        )).first()
        if existing_home:
            raise ConflictError(
                "This site already has a home page. Edit that one, or turn off "
                "'home page' on it first."
            )

    row = SitePage(
        school_id=school_id, parent_id=body.parent_id or None, slug=slug,
        title=body.title.strip(), nav_label=body.nav_label, is_home=body.is_home,
        show_in_nav=body.show_in_nav, sort_order=body.sort_order,
        content=body.content or {}, seo=body.seo or {},
        sections=_clean_sections(body.sections or []),
    )
    db.add(row)
    try:
        await db.flush()
    except Exception as exc:  # noqa: BLE001 — surface the unique index as a 409
        if "uq_site_page_slug" in str(exc):
            raise ConflictError(
                f"A page at '/{slug}' already exists here. Pick a different address."
            ) from exc
        raise
    paths = await _page_paths(db, school_id)
    out = _page_out(row, paths.get(str(row.id), slug))
    await db.commit()
    return out


@router.get("/pages/{page_id}", response_model=SitePageOut)
async def get_page_(
    page_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SitePageOut:
    """One page, document and all.

    The companion to ``fields=meta`` on the listing: read the cheap list to find
    which page you want, then read that one page. Scoped by ``get_tenant_db``
    like every other authenticated route here, so a page id from another school
    resolves to nothing.
    """
    school_id = active_school_id(principal)
    row = (await db.execute(
        select(SitePage).where(
            SitePage.id == page_id, SitePage.school_id == school_id
        )
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Page not found")
    paths = await _page_paths(db, school_id)
    out = _page_out(row, paths.get(str(row.id), row.slug))
    await db.commit()
    return out


@router.patch("/pages/{page_id}", response_model=SitePageOut)
async def update_page(
    page_id: str,
    body: SitePageUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SitePageOut:
    if body.html is not None:
        _assert_may_write_code(principal)
    school_id = active_school_id(principal)
    row = (await db.execute(
        select(SitePage).where(SitePage.id == page_id)
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Page not found")

    if body.sections is not None:
        row.sections = _clean_sections(body.sections)
    if body.html is not None:
        row.html = body.html or None
    if body.slug is not None:
        row.slug = _check_slug(body.slug)
    for field in ("title", "nav_label", "show_in_nav", "sort_order"):
        value = getattr(body, field)
        if value is not None:
            setattr(row, field, value.strip() if field == "title" else value)
    # Merged like the site settings: an editor that knows only some keys of a
    # page's content must not delete the rest.
    if body.content is not None:
        row.content = _merge_doc(row.content, body.content)
    if body.seo is not None:
        row.seo = _merge_doc(row.seo, body.seo)
    if body.parent_id is not None:
        # A page cannot be its own parent — that would make the path walk loop.
        if body.parent_id == page_id:
            raise AppError("A page cannot be nested inside itself.")
        row.parent_id = body.parent_id or None
    if body.is_home is not None:
        if body.is_home and not row.is_home:
            existing_home = (await db.execute(
                select(SitePage.id).where(
                    SitePage.school_id == school_id, SitePage.is_home.is_(True)
                )
            )).first()
            if existing_home:
                raise ConflictError("This site already has a home page.")
        row.is_home = body.is_home

    # Read before the flush: a clash rolls the transaction back and expires the
    # row, and reading row.slug then raises again, turning the 409 into a 500.
    slug = row.slug
    try:
        await db.flush()
    except Exception as exc:  # noqa: BLE001
        if "uq_site_page_slug" in str(exc):
            raise ConflictError(
                f"A page at '/{slug}' already exists here. Pick a different address."
            ) from exc
        raise
    # `updated_at` carries onupdate=func.now(), so the UPDATE leaves it expired
    # and reading it would trigger a lazy load — which raises MissingGreenlet on
    # an async session. Fetch it explicitly while the transaction is still open.
    # (Inserts don't need this: server defaults come back via RETURNING.)
    await db.refresh(row, ["updated_at"])
    paths = await _page_paths(db, school_id)
    out = _page_out(row, paths.get(str(row.id), row.slug))
    await db.commit()
    return out


@router.delete("/pages/{page_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_page(
    page_id: str,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    row = (await db.execute(
        select(SitePage).where(SitePage.id == page_id)
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Page not found")
    # Children go with it — the FK is ON DELETE CASCADE, so a deleted parent
    # cannot leave orphans pointing at a missing row.
    await db.delete(row)
    await db.commit()


# ---------------------------------------------------------------------------
# Publish (authenticated)
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# Media library
#
# The bytes go through ``skolar_common.storage``, which is a seam, not a
# backend: with a bucket configured it returns an https URL, and without one it
# returns the base64 back. That is why ``storage_key`` is the honest name for
# the column and ``url`` is computed on the way out — the two modes differ in
# what is stored, and callers should not have to care which is in play.
# ---------------------------------------------------------------------------

# Generous for a photograph, small enough that a stray PDF or video cannot park
# itself in a JSONB-adjacent column. Applies to the decoded bytes, not the
# base64, which is ~4/3 the size.
MAX_MEDIA_BYTES = 8 * 1024 * 1024
ALLOWED_MEDIA_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"}


def _media_out(row: SiteMedia) -> SiteMediaOut:
    return SiteMediaOut(
        id=str(row.id),
        # Only ever the URL form. In local mode the stored ref *is* the image,
        # and repeating it here would send every photograph twice per listing.
        storage_key=row.storage_key if storage.looks_like_url(row.storage_key) else "",
        filename=row.filename,
        content_type=row.content_type,
        size_bytes=row.size_bytes or 0,
        width=row.width,
        height=row.height,
        alt_text=row.alt_text,
        # What the page actually points at. In s3 mode the stored ref is already
        # a URL. In local mode it is the bytes, and this used to hand back a
        # data: URL containing the whole photograph — which worked for an <img>
        # and was ruinous everywhere else: a twelve-image listing was twelve
        # megabytes of base64, so the assistant that asked for the library got
        # its context filled and wrote pages with no pictures at all. Serving
        # the bytes at an address keeps every consumer cheap, and lets a browser
        # cache a photograph instead of re-parsing it inside every page.
        #
        # Root-relative on purpose: both the portal and the school-site app
        # proxy /api to the gateway, so one form works from either origin.
        #
        # A disk/s3 reference (/api/files/...) is served only to signed-in
        # members of the school, which a visitor to the public website is not,
        # so it goes through /raw as well. Only a legacy absolute URL (a public
        # bucket object from before refs were routed) is handed out as it is.
        url=(
            row.storage_key
            if row.storage_key.startswith(("http://", "https://"))
            else f"/api/erp/site/media/{row.id}/raw"
        ),
    )


@router.get("/media", response_model=list[SiteMediaOut])
async def list_media(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[SiteMediaOut]:
    school_id = active_school_id(principal)
    rows = (await db.execute(
        select(SiteMedia)
        .where(SiteMedia.school_id == school_id)
        .order_by(SiteMedia.created_at.desc())
    )).scalars().all()
    return [_media_out(r) for r in rows]


@router.post("/media", response_model=SiteMediaOut, status_code=status.HTTP_201_CREATED)
async def upload_media(
    body: SiteMediaIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SiteMediaOut:
    school_id = active_school_id(principal)
    content_type = body.content_type.split(";")[0].strip().lower()
    if content_type not in ALLOWED_MEDIA_TYPES:
        raise AppError(
            f"{content_type or 'That file'} is not an image the site can show. "
            "Use a PNG, JPEG, WebP, GIF or SVG."
        )

    # A browser's FileReader hands back a full data: URL; accept either form
    # rather than making every caller remember to strip the prefix.
    raw_b64 = body.data_b64
    if raw_b64.startswith("data:"):
        _, _, raw_b64 = raw_b64.partition(",")
    raw_b64 = "".join(raw_b64.split())
    try:
        size = len(base64.b64decode(raw_b64, validate=True))
    except (binascii.Error, ValueError) as exc:
        raise AppError("That upload could not be read. Try the file again.") from exc
    if size == 0:
        raise AppError("That file is empty.")
    if size > MAX_MEDIA_BYTES:
        raise AppError(
            f"That image is {size // (1024 * 1024)} MB. The limit is "
            f"{MAX_MEDIA_BYTES // (1024 * 1024)} MB — try a smaller one."
        )

    # boto3 is blocking on the s3 path, and does no IO at all on the local one.
    stored = await asyncio.to_thread(
        storage.store_upload,
        raw_b64=raw_b64, filename=body.filename,
        content_type=content_type, key_prefix="site",
        school_id=school_id, max_bytes=MAX_MEDIA_BYTES,
    )

    # The same photograph twice is one photograph. A site import walks an old
    # website and meets the school's crest on every page, and a 409 halfway
    # through would strand the import over something that is not a problem.
    existing = (await db.execute(
        select(SiteMedia).where(
            SiteMedia.school_id == school_id,
            func.md5(SiteMedia.storage_key) == func.md5(stored),
        )
    )).scalars().first()
    if existing is not None:
        return _media_out(existing)

    row = SiteMedia(
        school_id=school_id, storage_key=stored, filename=body.filename[:255],
        content_type=content_type, size_bytes=size,
        width=body.width, height=body.height, alt_text=body.alt_text,
        uploaded_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    out = _media_out(row)
    await db.commit()
    return out


@router.get("/media/{media_id}/raw")
async def media_bytes(
    media_id: str,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> Response:
    """The photograph itself.

    Public and unauthenticated, which is the honest description of an image on a
    school's public website — it is served to every visitor by definition. The
    id is a UUID, so this is not a way to enumerate a school's library, and only
    someone who can already edit the site can put anything into it.

    Inline (local mode) bytes are decoded from the row; a disk/s3 reference is
    read through storage, and only if its key belongs to the row's own school.
    A legacy absolute URL is already public and is not proxied.

    It is served on the app's own origin, so it must never be a document that
    can run script there: an SVG is an image inside an ``<img>`` but a page with
    ``<script>`` when opened directly. ``nosniff`` keeps every file the type the
    row says, and an SVG carries a sandboxing CSP (no script, opaque origin).
    """
    row = (await db.execute(
        select(SiteMedia).where(SiteMedia.id == media_id)
    )).scalar_one_or_none()
    if row is None or row.storage_key.startswith(("http://", "https://")):
        raise NotFoundError("No such image")
    if storage.looks_like_url(row.storage_key):
        try:
            raw = await asyncio.to_thread(
                storage.read_stored, row.storage_key, school_id=str(row.school_id)
            )
        except (OSError, ValueError) as exc:
            raise NotFoundError("That image could not be read") from exc
    else:
        try:
            raw = base64.b64decode(row.storage_key, validate=False)
        except (binascii.Error, ValueError) as exc:
            raise NotFoundError("That image could not be read") from exc
    media_type = row.content_type or "application/octet-stream"
    return Response(
        content=raw,
        media_type=media_type,
        headers={
            # Immutable: the row's bytes never change — a re-upload makes a new
            # row with a new id — so this can be cached hard by anything.
            "cache-control": "public, max-age=31536000, immutable",
            **storage.serving_headers(media_type),
        },
    )


@router.delete("/media/{media_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_media(
    media_id: str,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    school_id = active_school_id(principal)
    row = (await db.execute(
        select(SiteMedia).where(SiteMedia.school_id == school_id, SiteMedia.id == media_id)
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That image is not in the library.")
    # The catalogue row goes; the object in the bucket is left. A page still
    # pointing at the URL keeps rendering, which is the failure everyone would
    # rather have than a hole where a photograph was.
    await db.delete(row)
    await db.commit()


@router.post("/publish", response_model=SiteSettingsOut)
async def publish(
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SiteSettingsOut:
    """Copy every draft into its published slot, in one transaction.

    Publishing is all-or-nothing across the whole site: a site published
    page-by-page can go live with a nav linking to pages that are still drafts,
    which reads to a visitor as a broken site.
    """
    school_id = active_school_id(principal)
    settings_row = await _get_or_create_settings(db, school_id)

    home = (await db.execute(
        select(SitePage.id).where(
            SitePage.school_id == school_id, SitePage.is_home.is_(True)
        )
    )).first()
    if home is None:
        raise AppError(
            "Add a home page before publishing — visitors landing on the site "
            "would otherwise get nothing."
        )

    pages = list((await db.execute(
        select(SitePage).where(SitePage.school_id == school_id)
    )).scalars())
    for page in pages:
        page.published_content = page.content or {}
        page.published_sections = page.sections or []
        page.published_html = page.html
        page.status = "published"

    settings_row.published_content = settings_row.content or {}
    settings_row.published_custom_css = settings_row.custom_css
    settings_row.published_custom_js = settings_row.custom_js
    settings_row.status = "published"
    settings_row.published_at = datetime.now(UTC)
    settings_row.published_by = principal.user_id

    await db.flush()
    out = _settings_out(settings_row)
    await db.commit()
    return out


@router.post("/unpublish", response_model=SiteSettingsOut)
async def unpublish(
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SiteSettingsOut:
    """Take the site offline. Drafts are untouched, so republishing restores it."""
    school_id = active_school_id(principal)
    row = await _get_or_create_settings(db, school_id)
    row.status = "draft"
    await db.flush()
    out = _settings_out(row)
    await db.commit()
    return out


# ---------------------------------------------------------------------------
# Public renderer feed (ANONYMOUS — read the module docstring before editing)
# ---------------------------------------------------------------------------
def _with_defaults(
    template_key: str, content: dict | None, school_name: str,
    facts: dict | None = None, *, sample: bool = False,
) -> dict:
    """Template demo copy underneath the school's own content.

    A template is only worth choosing if choosing it produces something. Without
    this, a school that picks "Heritage" and publishes gets a page of empty
    headings — the design is there but every word is missing, which reads as
    broken rather than unfinished. Layering the source template's demo copy
    underneath means publishing immediately yields a complete, coherent site,
    and every field the school fills in replaces one line of it.

    The school's real name always wins over the demo school's, because seeing
    another school's name on your own site is the one default that alarms people.

    Only the template's design copy is layered (site_templates.DESIGN_KEYS) —
    never the sample school's facts. A published site used to show a fictional
    Lucknow school's address, phone, CBSE affiliation number and principal under
    the real school's name. The real facts the ERP holds (``facts``: address,
    phone, board and affiliation) fill those fields instead, and what the school
    has not entered stays empty. ``sample`` keeps the whole demo for the
    template gallery, where it is plainly a sample.
    """
    merged = dict(
        site_templates.template_defaults(template_key) if sample
        else site_templates.design_defaults(template_key)
    )
    if sample:
        # Even in the gallery, never another school's address, phone,
        # affiliation or crest: a principal looking at a template sees their own
        # (Principal BUG-136, BUG-137). The sample's design copy stays.
        for key in _SAMPLE_FACT_KEYS:
            merged.pop(key, None)
    merged.update({k: v for k, v in (facts or {}).items() if v not in (None, "", [], {})})
    merged.update({k: v for k, v in _settings_as_profile(content).items() if v not in (None, "", [], {})})
    merged.update({k: v for k, v in (content or {}).items() if v not in (None, "", [], {})})
    for key in ("profile.name", "profile.name_en"):
        if not (content or {}).get(key):
            merged[key] = school_name
    if not merged.get("profile.crest"):
        merged["profile.crest"] = initials_of(school_name)
    return merged


# What a template sample says about its fictional school, never shown as the real one's.
_SAMPLE_FACT_KEYS = (
    "profile.address", "profile.phone", "profile.affiliation", "profile.contact", "profile.crest",
    # The samples' taglines name their towns ("Lucknow · Established 1954").
    "profile.tagline", "profile.tagline_en", "profile.tagline_hi",
)

_NAME_FILLER = {"the", "of", "and", "&", "school", "public", "senior", "secondary", "high", "higher", "academy", "international", "convent", "vidyalaya", "college"}


def initials_of(name: str) -> str:
    """Two letters for a crest or logo tile: the school's own name, not the
    sample's "SA" (BUG-136). "Green Valley Public School" -> "GV"; a one-word
    name gives its first two letters."""
    words = [w for w in (name or "").replace(".", " ").split() if w[:1].isalpha()]
    main = [w for w in words if w.lower() not in _NAME_FILLER] or words
    if len(main) >= 2:
        return (main[0][0] + main[1][0]).upper()
    return (main[0][:2] if main else "").upper()


def _settings_as_profile(content: dict | None) -> dict:
    """Site Settings' own keys in the keys the templates read.

    Site Settings saves `tagline`, `logo_url`, `address`, `phone` and `email`,
    but every template reads `profile.tagline`, `profile.logo`,
    `profile.address`, `profile.phone` and `profile.contact`, so what a school
    typed there never reached its site (BUG-137). A profile.* value the school
    set elsewhere still wins (it is layered after this)."""
    c = content or {}
    phone, email = str(c.get("phone") or "").strip(), str(c.get("email") or "").strip()
    out: dict = {
        "profile.tagline": str(c.get("tagline") or "").strip(),
        "profile.logo": str(c.get("logo_url") or "").strip(),
        "profile.address": str(c.get("address") or "").strip(),
        "profile.phone": phone,
    }
    if phone or email:
        out["profile.contact"] = [{"line": x} for x in (phone, email) if x]
    return out


def _content_with_name(content: dict | None, school_name: str) -> dict:
    """The school's own site content, and nothing invented.

    The authored counterpart to ``_with_defaults``. A written site draws none of
    this — its pages carry their own markup — so the only thing worth keeping is
    the school's name, which a few shared components still read.
    """
    out = dict(content or {})
    for key in ("profile.name", "profile.name_en"):
        if not out.get(key):
            out[key] = school_name
    return out


def _hero_layered(sections: list | None, template_key: str) -> list:
    """Template banner copy underneath the page's hero block.

    Same principle as ``_with_defaults`` does for site content, and for the same
    reason: the hero is a block now, but a school that never wrote its own
    banner must still get the template's design rather than an empty bar. The
    block's own values always win; the defaults only fill gaps.

    Applied on the way out rather than on save, so a template change re-layers
    the new template's copy under whatever the school actually wrote.
    """
    rows = sections or []
    if not any(isinstance(b, dict) and b.get("type") == "hero" for b in rows):
        return rows
    base = site_templates.hero_defaults(template_key)
    out = []
    for block in rows:
        if isinstance(block, dict) and block.get("type") == "hero":
            merged = dict(base)
            merged.update({k: v for k, v in (block.get("content") or {}).items()
                           if v not in (None, "", [], {})})
            block = {**block, "content": merged}
        out.append(block)
    return out


def _build_nav(pages: list[SitePage], paths: dict[str, str]) -> list[PublicNavItem]:
    """The menu tree, two-pass: top-level items first, then children hung off them.

    A child whose parent is absent from ``pages`` (unpublished, in the public
    case) has no reachable path, so it is dropped rather than rendered as a link
    that 404s.
    """
    by_id = {str(p.id): p for p in pages}
    nav: list[PublicNavItem] = []
    node_for: dict[str, PublicNavItem] = {}
    # The home page leads the menu when the school ticked "Show in menu" for it.
    # It used to be dropped whatever the tick said, so a site's menu had no way
    # back to its own front page (WEBS-016). Its path is the site root.
    for p in pages:
        if p.is_home and p.show_in_nav:
            nav.append(PublicNavItem(label=p.nav_label or p.title, path=""))
            break
    for p in pages:
        if p.is_home or not p.show_in_nav or p.parent_id:
            continue
        node = PublicNavItem(label=p.nav_label or p.title, path=paths.get(str(p.id), p.slug))
        node_for[str(p.id)] = node
        nav.append(node)
    for p in pages:
        parent_key = str(p.parent_id) if p.parent_id else None
        if p.is_home or not p.show_in_nav or parent_key is None:
            continue
        parent_node = node_for.get(parent_key)
        if parent_node is None and parent_key not in by_id:
            continue
        if parent_node is not None:
            parent_node.children.append(
                PublicNavItem(label=p.nav_label or p.title, path=paths.get(str(p.id), p.slug))
            )
    return nav


async def _resolve_school(db: AsyncSession, slug: str) -> tuple[str, str]:
    """Slug -> (school_id, name). Mirrors the public admission-enquiry route.

    Only ``active`` schools resolve: a suspended or archived school's site must
    go dark with the rest of its account, not linger on the public internet.
    """
    row = (await db.execute(
        text("SELECT id, name FROM schools WHERE lower(slug) = :slug AND status = 'active'"),
        {"slug": slug.strip().lower()},
    )).first()
    if row is None:
        raise NotFoundError("No school website found at this address")
    return str(row[0]), row[1]


@router.get("/public/{slug}", response_model=PublicSiteOut)
async def public_site(
    slug: str,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> PublicSiteOut:
    """Site chrome + navigation for ``<slug>.skolarbot.com``.

    404s unless the site is published. A school that has registered but never
    built a site has no public presence — the renderer turns this 404 into the
    "coming soon" card rather than showing a half-built site.
    """
    school_id, school_name = await _resolve_school(db, slug)
    settings_row = (await db.execute(
        select(SiteSettings).where(SiteSettings.school_id == school_id)
    )).scalar_one_or_none()
    if settings_row is None or settings_row.status != "published":
        raise NotFoundError("This school has not published a website yet")

    paths = await _page_paths(db, school_id)
    pages = list((await db.execute(
        select(SitePage)
        .where(SitePage.school_id == school_id, SitePage.status == "published")
        .order_by(SitePage.sort_order, SitePage.title)
    )).scalars())
    nav = _build_nav(pages, paths)
    authored = any((p.published_html or "").strip() for p in pages)

    return PublicSiteOut(
        school_name=school_name, slug=slug.strip().lower(),
        template_key=settings_row.template_key, theme=settings_row.theme or {},
        # published_content, never content — see the module docstring. Template
        # defaults fill the gaps so an untouched section still renders.
        # Not for an authored site: no template renders this, so the demo copy
        # is never read and only travels. It was travelling in every page's RSC
        # payload — a fictional Lucknow school's address, phone numbers and CBSE
        # affiliation number, four fifths of the weight of a page that displayed
        # none of it, on a site most parents open on mobile data.
        content=(
            _content_with_name(settings_row.published_content, school_name)
            if authored
            else _with_defaults(
                settings_row.template_key, settings_row.published_content, school_name,
                await _school_facts(db, str(school_id)),
            )
        ),
        custom_css=settings_row.published_custom_css,
        custom_js=settings_row.published_custom_js,
        nav=nav,
        # From the rows already in hand for the nav — see PublicSiteOut.authored.
        authored=authored,
    )


@router.get("/public/{slug}/page", response_model=PublicPageOut)
async def public_page(
    slug: str,
    path: str = "",
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> PublicPageOut:
    """One published page. ``path`` is the full public path ("about" or
    "about/vision-mission"); empty means the home page."""
    school_id, _name = await _resolve_school(db, slug)
    settings_row = (await db.execute(
        select(SiteSettings).where(SiteSettings.school_id == school_id)
    )).scalar_one_or_none()
    if settings_row is None or settings_row.status != "published":
        raise NotFoundError("This school has not published a website yet")

    paths = await _page_paths(db, school_id)
    wanted = path.strip("/").lower()
    pages = list((await db.execute(
        select(SitePage)
        .where(SitePage.school_id == school_id, SitePage.status == "published")
    )).scalars())
    for page in pages:
        if paths.get(str(page.id), page.slug) == wanted:
            return PublicPageOut(
                title=page.title, path=wanted,
                content=page.published_content or {},
                html=page.published_html,
                sections=_hero_layered(page.published_sections, settings_row.template_key),
                seo=page.seo or {},
            )
    raise NotFoundError("Page not found")


# ---------------------------------------------------------------------------
# Preview (draft content, and an unsaved template choice)
#
# Two jobs, one mechanism:
#   * "Preview site"      — see the DRAFT before publishing it.
#   * template gallery    — see YOUR content in a template before choosing it,
#                           without writing that choice to the database.
#
# The renderer is a separate app the browser talks to, so it cannot carry the
# principal's session. It gets a short-lived signed token instead. Deliberately
# NOT the scoped access token: that one grants the whole ERP, lives for fifteen
# minutes, and would end up in a URL, browser history, and any referrer header
# the page emits. This token says one thing — "show school X's draft site" — and
# expires in thirty minutes.
# ---------------------------------------------------------------------------
_PREVIEW_TTL = timedelta(minutes=30)
_PREVIEW_TOKEN_TYPE = "site_preview"


@router.post("/preview-token")
async def mint_preview_token(
    # ERP_MANAGE, not ERP_READ: a preview runs the draft's own markup and
    # script, and every teacher and office employee holds ERP_READ. Only the
    # principal portal's Website screens ask for one, and those are the
    # editor's (portals/principal/lib/site.ts, usePreviewToken).
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A token the renderer will accept for this school's draft site."""
    school_id = active_school_id(principal)
    row = (await db.execute(
        text("SELECT slug FROM schools WHERE id = :id"), {"id": school_id}
    )).first()
    await db.commit()
    slug = (row[0] if row else "") or ""
    token = create_token(
        subject=school_id,
        secret=_settings.jwt_secret_key,
        algorithm=_settings.jwt_algorithm,
        expires_delta=_PREVIEW_TTL,
        token_type=_PREVIEW_TOKEN_TYPE,
        # The one address this draft may render on: see _check_preview_address.
        extra_claims={"site": slug.lower()},
    )
    return {
        "token": token,
        "slug": slug,
        "expires_in": int(_PREVIEW_TTL.total_seconds()),
    }


def _school_from_preview_token(token: str, site: str | None = None) -> str:
    """school_id from a preview token, or 403.

    The ``type`` check is the important line: without it any valid access token
    would also open a preview, which quietly turns a 30-minute read-only grant
    into whatever else that token can do. ``site`` is the address the renderer
    is serving the preview on; see ``_check_preview_address``.
    """
    try:
        claims = decode_token(
            token, secret=_settings.jwt_secret_key, algorithms=[_settings.jwt_algorithm]
        )
    except TokenError as exc:
        raise ForbiddenError("This preview link has expired. Open the preview again.") from exc
    if claims.get("type") != _PREVIEW_TOKEN_TYPE:
        raise ForbiddenError("Not a preview link")
    subject = claims.get("sub")
    if not subject:
        raise ForbiddenError("Not a preview link")
    _check_preview_address(claims, site)
    return str(subject)


def _check_preview_address(claims: dict, site: str | None) -> None:
    """A draft renders only on its own school's address, or 403.

    The renderer runs a draft as written — its markup, stylesheet and script
    (school-site components/CustomPage.tsx) — on whatever address it is opened
    at, and a school's address is also its portal's origin, where its members'
    sign-in tokens are kept. The token used to be checked for its school and
    nothing else, so a teacher at school A could mint one and send school B's
    principal ``https://<b>…/site-preview/?preview=<A's token>``: A's draft
    script then ran on B's origin and could read B's principal's session.

    So the renderer passes the school its Host names (``site``, from
    resolveSlug) and the token must be that school's (its ``site`` claim, set
    when minted). With per-school addresses on, nothing legitimately opens a
    preview anywhere but on the school's own address — the editor is the
    principal portal, which runs there — so a request naming no address is
    refused as well. Off, every school shares one origin and there is no
    address to tie a preview to; the /site-preview sandbox (website
    next.config.mjs) is what stands between a draft and that origin.
    """
    bound = str(claims.get("site") or "").strip().lower()
    asked = (site or "").strip().lower()
    if asked and asked != bound:
        raise ForbiddenError("This preview belongs to another school's address.")
    if not asked and sites.enabled():
        raise ForbiddenError("Open the preview from your school's own address.")


async def _school_facts(db: AsyncSession, school_id: str) -> dict:
    """What the ERP knows about the school, in the site's content keys.

    The school's row (address, city, phone) and its General Settings (board,
    affiliation/registration number, contact). Empty when the school has not
    entered it — a site field is better blank than invented.
    """
    row = (await db.execute(text(
        "SELECT address, city, phone FROM schools WHERE id = CAST(:id AS uuid)"
    ), {"id": school_id})).first()
    general = (await db.execute(text(
        "SELECT value FROM school_settings WHERE school_id = CAST(:id AS uuid) AND key = 'general' LIMIT 1"
    ), {"id": school_id})).scalar_one_or_none() or {}
    g = general if isinstance(general, dict) else {}
    address = "\n".join(x for x in (
        (row.address if row else None) or g.get("address"), (row.city if row else None) or g.get("city"),
    ) if x)
    phone = (row.phone if row else None) or g.get("phone") or ""
    email = g.get("email") or ""
    board, reg = (g.get("board") or "").strip(), (g.get("regNo") or "").strip()
    return {
        "profile.address": address,
        "profile.phone": phone,
        "profile.affiliation": f"{board} Affiliation No. {reg}" if board and reg else "",
        "profile.contact": [{"line": x} for x in (phone, email) if x],
    }


async def _school_name(db: AsyncSession, school_id: str) -> str:
    row = (await db.execute(
        text("SELECT name FROM schools WHERE id = :id"), {"id": school_id}
    )).first()
    if row is None:
        raise NotFoundError("School not found")
    return row[0]


@router.get("/preview/{token}", response_model=PublicSiteOut)
async def preview_site(
    token: str,
    template: str | None = None,
    site: str | None = None,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> PublicSiteOut:
    """Draft site chrome. ``template`` overrides the saved choice for this render
    only — that is what lets the gallery show a template before committing to it.
    ``site`` is the school address the renderer is serving it on.
    """
    school_id = _school_from_preview_token(token, site=site)
    name = await _school_name(db, school_id)
    settings_row = (await db.execute(
        select(SiteSettings).where(SiteSettings.school_id == school_id)
    )).scalar_one_or_none()

    template_key = template or (settings_row.template_key if settings_row else "heritage")
    if template_key not in _TEMPLATE_KEYS:
        raise AppError(f"Unknown template '{template_key}'")

    paths = await _page_paths(db, school_id)
    # Every page, whatever its status — a preview that hid drafts would show the
    # published site, which is precisely what the principal is trying to compare
    # against.
    pages = list((await db.execute(
        select(SitePage).where(SitePage.school_id == school_id)
        .order_by(SitePage.sort_order, SitePage.title)
    )).scalars())

    authored = any((p.html or "").strip() for p in pages)
    # A gallery preview is the one time an authored site still wants the demo
    # copy: `template` is set precisely because the principal is looking at what
    # a template would do with their content, and a template with no copy in it
    # shows nothing.
    layered = not authored or template is not None

    return PublicSiteOut(
        school_name=name, slug="preview", template_key=template_key,
        theme=(settings_row.theme if settings_row else {}) or {},
        content=(
            _with_defaults(
                template_key, settings_row.content if settings_row else {}, name,
                await _school_facts(db, str(school_id)),
                # The gallery's look at a template it is not using yet: the
                # full sample, which is what a gallery preview is.
                sample=template is not None,
            )
            if layered
            else _content_with_name(settings_row.content if settings_row else {}, name)
        ),
        # The draft stylesheet, so a preview shows the restyle that has not been
        # published yet — the whole point of looking at one.
        custom_css=settings_row.custom_css if settings_row else None,
        custom_js=settings_row.custom_js if settings_row else None,
        nav=_build_nav(pages, paths),
        # The DRAFT's html, so a site half-way through being built already
        # counts as authored — which is exactly when it matters, because that
        # is when most of its pages are still empty.
        authored=authored,
    )


@router.get("/preview/{token}/page", response_model=PublicPageOut)
async def preview_page(
    token: str,
    path: str = "",
    site: str | None = None,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> PublicPageOut:
    """One page from the draft, on the school's own address (``site``)."""
    school_id = _school_from_preview_token(token, site=site)
    paths = await _page_paths(db, school_id)
    wanted = path.strip("/").lower()
    # Needed only to layer the template's banner copy under the page's hero
    # block — the rest of this endpoint is page rows.
    settings_row = (await db.execute(
        select(SiteSettings).where(SiteSettings.school_id == school_id)
    )).scalar_one_or_none()
    template_key = settings_row.template_key if settings_row else "heritage"
    pages = list((await db.execute(
        select(SitePage).where(SitePage.school_id == school_id)
    )).scalars())
    for page in pages:
        if paths.get(str(page.id), page.slug) == wanted:
            return PublicPageOut(
                title=page.title, path=wanted,
                # content/sections/html, not the published copies: the draft is
                # the point here.
                content=page.content or {},
                html=page.html,
                sections=_hero_layered(page.sections, template_key),
                seo=page.seo or {},
            )
    raise NotFoundError("Page not found")
