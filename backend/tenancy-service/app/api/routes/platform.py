"""Platform (super-admin) control-plane: activity log, stats and settings."""

from __future__ import annotations

from datetime import date, datetime, time, timezone

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from skolar_common.exceptions import AppError, ConflictError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Principal, Role
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_public_db, get_tenant_db, require_roles
from app.models import PlatformSetting
from app.repositories import ActivityLogRepository, SchoolRepository, members_count, people_count
from app.schemas import (
    ActivityLogOut,
    ActivityStats,
    PlatformSettingIn,
    PlatformSettingOut,
    PlatformStats,
)

router = APIRouter(prefix="/api/tenancy", tags=["platform"])

_superadmin = require_roles(Role.SUPERADMIN)


@router.get("/activity", response_model=Page[ActivityLogOut], dependencies=[Depends(_superadmin)])
async def activity(
    pg: PaginationParams = Depends(),
    q: str | None = Query(None, max_length=200, description="Text in the action, actor, target type or target id"),
    action: list[str] | None = Query(None, description="Only these actions (repeatable), e.g. auth.login"),
    date_from: date | None = Query(None, description="From this UTC day, inclusive"),
    date_to: date | None = Query(None, description="To this UTC day, inclusive"),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ActivityLogOut]:
    """The platform audit trail, newest first, filtered server-side.

    It used to take only limit/offset, so every reader fetched the newest 100
    rows and filtered those: the Security page's search and the reports' date
    range quietly covered one page of the log, and older events looked gone.
    ``meta.total`` is the number that matched the filters."""
    rows, total = await ActivityLogRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, q=q, actions=action, date_from=date_from, date_to=date_to,
    )
    items = [
        ActivityLogOut(
            id=str(r.id), actor_email=r.actor_email, action=r.action,
            target_type=r.target_type, target_id=r.target_id, detail=r.detail,
            created_at=r.created_at,
        )
        for r in rows
    ]
    return Page.create(items, total=total, params=pg)


@router.get("/activity/stats", response_model=ActivityStats, dependencies=[Depends(_superadmin)])
async def activity_stats(
    since: datetime | None = Query(None, description="Start of the reader's today; UTC midnight when omitted"),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ActivityStats:
    """Counts over the whole log for the Security page's cards."""
    if since is None:
        since = datetime.combine(datetime.now(timezone.utc).date(), time.min, tzinfo=timezone.utc)
    elif since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    return ActivityStats(**await ActivityLogRepository(db).stats(since=since))


class MaintenanceState(BaseModel):
    """What every portal needs to know to take itself offline. Public on purpose:
    a signed-out visitor must be told the platform is down rather than shown a
    login form that cannot work."""

    enabled: bool = False
    banner: str | None = None
    allow_superadmin: bool = True


@router.get("/maintenance", response_model=MaintenanceState)
async def maintenance(db: AsyncSession = Depends(get_public_db, scope="function")) -> MaintenanceState:
    """Read the declared maintenance window.

    Declaring maintenance used to change nothing at all — the setting was stored
    and no portal ever read it, so the only way to take the platform down was
    the process manager. This endpoint, the API guard in ``main.py`` and the
    portals' own check together make the switch real.
    """
    row = (await db.execute(
        select(PlatformSetting).where(PlatformSetting.key == "maintenance")
    )).scalar_one_or_none()
    value = (row.value or {}) if row else {}
    banner = value.get("banner")
    return MaintenanceState(
        enabled=bool(value.get("enabled")),
        banner=banner if isinstance(banner, str) and banner.strip() else None,
        allow_superadmin=bool(value.get("allow_superadmin", True)),
    )


@router.get("/stats", response_model=PlatformStats, dependencies=[Depends(_superadmin)])
async def stats(db: AsyncSession = Depends(get_tenant_db, scope="function")) -> PlatformStats:
    """Platform totals.

    ``schools`` counts LIVE tenants — archived ones are soft-deleted and are
    reported separately, so the dashboard and the tenant directory can no longer
    give different answers to "how many schools are on the platform".

    ``members`` is memberships and ``people`` is distinct humans. Someone with a
    role at two schools is two memberships and one person; reporting the former
    as "Platform Users" double-counts them.
    """
    repo = SchoolRepository(db)
    total, active = await repo.counts()
    return PlatformStats(
        schools=total, active_schools=active,
        archived_schools=await repo.archived_count(),
        members=await members_count(db),
        people=await people_count(db),
    )


# ---- Platform settings ----------------------------------------------------
# Platform-wide configuration for the control plane. Superadmin only, and
# deliberately not tenant-scoped: these describe the platform, not a school.
#
# ``key`` is a path parameter, so it is checked against SETTING_KEYS rather than
# taken on trust: an unknown key used to create a row for it, letting the table
# accumulate whatever a caller typed, and a key over the column's 64 characters
# surfaced as a 500 from the database instead of a 4xx from the route.
#
# The value is JSON by design (see PlatformSetting), but "any JSON object" is
# not the same as "anything": each key declares the fields it knows about, so a
# typo cannot quietly become a stored setting nobody reads.

_SCALAR = (str, int, float, bool)

SETTING_FIELDS: dict[str, frozenset[str]] = {
    "platform_profile": frozenset({"platform_name", "support_email", "timezone", "currency", "academic_year"}),
    "branding": frozenset({"portal_name", "primary_color", "logo_url"}),
    "domains": frozenset({"root_domain", "admin_subdomain", "custom_domain"}),
    "academic_defaults": frozenset({"academic_year", "grading_scale", "week_start"}),
    "feature_flags": frozenset({"ai_tutor_beta", "bulk_import", "smart_timetable", "student_assessment"}),
    "maintenance": frozenset({"enabled", "banner", "allow_superadmin"}),
}
SETTING_KEYS = frozenset(SETTING_FIELDS)

_MAX_VALUE_LEN = 512


def _known(key: str) -> frozenset[str]:
    fields = SETTING_FIELDS.get(key)
    if fields is None:
        raise NotFoundError(f"Unknown platform setting '{key}'")
    return fields


def _clean(key: str, value: dict) -> dict:
    """Keep the fields this setting declares, drop the rest, and reject values
    that are not simple scalars. Unknown fields are an error rather than a
    silent drop — a caller sending them is working from a stale contract."""
    known = _known(key)
    unknown = sorted(set(value) - known)
    if unknown:
        raise AppError(f"Unknown field(s) for '{key}': {', '.join(unknown)}")
    out: dict = {}
    for name, raw in value.items():
        if raw is None:
            continue
        if not isinstance(raw, _SCALAR):
            raise AppError(f"'{name}' must be a text, number or true/false value")
        if isinstance(raw, str):
            raw = raw.strip()
            if len(raw) > _MAX_VALUE_LEN:
                raise AppError(f"'{name}' is longer than {_MAX_VALUE_LEN} characters")
            if not raw:
                continue
        out[name] = raw
    return out


@router.get("/platform-settings/{key}", response_model=PlatformSettingOut, dependencies=[Depends(_superadmin)])
async def get_platform_setting(key: str, db: AsyncSession = Depends(get_tenant_db, scope="function")) -> PlatformSettingOut:
    """Read one setting. A *known* key that has never been saved returns an empty
    value rather than a 404, so the caller can render defaults without
    special-casing "never saved"; an *unknown* key is still a 404."""
    _known(key)
    row = (await db.execute(select(PlatformSetting).where(PlatformSetting.key == key))).scalar_one_or_none()
    if row is None:
        return PlatformSettingOut(key=key, value={}, updated_at=None)
    return PlatformSettingOut(key=row.key, value=row.value or {}, updated_at=row.updated_at)


@router.put("/platform-settings/{key}", response_model=PlatformSettingOut, dependencies=[Depends(_superadmin)])
async def put_platform_setting(
    key: str,
    body: PlatformSettingIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PlatformSettingOut:
    """Upsert one setting.

    The write replaces the whole value, so two admins editing the same section
    would otherwise silently overwrite each other. ``if_unmodified_since`` makes
    that visible: send the ``updated_at`` the edit started from and a write that
    lands after someone else's is a 409 instead of a clobber. Omitting it keeps
    the old last-write-wins behaviour for callers that do not track it.

    Changing platform configuration is an auditable act — feature flags and
    maintenance mode especially — so it is recorded in the same activity log
    that school mutations write to, and that the Super Admin audit trail reads.
    """
    incoming = _clean(key, body.value)
    row = (await db.execute(select(PlatformSetting).where(PlatformSetting.key == key))).scalar_one_or_none()

    if body.if_unmodified_since is not None:
        current = row.updated_at if row else None
        # updated_at is stored tz-aware; a caller may still send a naive stamp.
        # Comparing the two would raise, so read a naive one as UTC.
        since = body.if_unmodified_since
        if since.tzinfo is None:
            since = since.replace(tzinfo=timezone.utc)
        if current is not None and current > since:
            raise ConflictError(
                "This setting was changed by someone else while you were editing. "
                "Reload to see their version before saving.",
                details={"key": key, "updated_at": current.isoformat()},
            )

    before = dict(row.value or {}) if row else {}
    changed = sorted(
        name for name in set(before) | set(incoming) if before.get(name) != incoming.get(name)
    )

    # A save that changes nothing should not move updated_at — assigning the
    # attribute marks it dirty either way, and the bumped stamp would read to
    # the next editor as someone else's write.
    if not changed and row is not None:
        return PlatformSettingOut(key=row.key, value=row.value or {}, updated_at=row.updated_at)

    if row is None:
        row = PlatformSetting(key=key, value=incoming)
        db.add(row)
    else:
        row.value = incoming
    await db.flush()
    await db.refresh(row)

    if changed:
        # Field names only — a value can be an address or a domain, and the
        # activity log is a broader audience than the settings page.
        await ActivityLogRepository(db).record(
            actor_user_id=principal.user_id, actor_email=principal.email,
            action="platform_setting.updated", target_type="platform_setting",
            target_id=key, detail={"fields": changed},
        )

    return PlatformSettingOut(key=row.key, value=row.value or {}, updated_at=row.updated_at)
