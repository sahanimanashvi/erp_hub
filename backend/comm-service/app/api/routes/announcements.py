"""Announcements — broadcast, pull-based, audience-filtered by the caller's role."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import members_of_school, notify_users
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import notice_html
from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import Announcement, Notification
from app.repositories import AnnouncementRepository
from app.schemas import AnnouncementCreate, AnnouncementOut, AnnouncementUpdate, Ok

router = APIRouter(prefix="/api/comm", tags=["announcements"])

_announce = require(Permission.COMM_ANNOUNCE)
_read = require(Permission.COMM_READ)

# "Employees" is one audience on the Notice Board, but a school's employees hold
# several roles — a teacher is not a member with role "staff". Targeting the
# literal string therefore reached nobody: every employee of Green Valley is a
# "teacher", "accountant", "hr" or "principal" membership, and none of them
# matched. An employee notice means all of these, and a reader in any of them
# sees it.
_EMPLOYEE_ROLES = ("staff", "teacher", "accountant", "hr", "principal")


def audience_roles(value: str | None) -> list[str]:
    """The roles a role-targeted notice is for.

    A notice used to be for one role ("student"). The Notice Board's Display To
    now takes several, and one notice for several roles is ONE row, with its
    roles comma-separated in ``audience_value`` ("student,parent") — no second
    notice per role, and no migration: an old single-role notice is simply a
    list of one (sheet round 11, BUG-157).
    """
    out: list[str] = []
    for part in str(value or "").split(","):
        role = part.strip().lower()
        if role and role not in out:
            out.append(role)
    return out


def _normalise_roles(payload: dict, current_type: str | None = None) -> None:
    """Store a role list as one canonical comma-separated string.

    ``current_type``: on an edit, the notice's stored audience type, for an edit
    that sends a new role list without the type."""
    if payload.get("audience_type", current_type) == "role" and "audience_value" in payload:
        roles = audience_roles(payload.get("audience_value"))
        if not roles:
            raise ValidationError("Choose who the notice is for.")
        payload["audience_value"] = ",".join(roles)


async def _audience_user_ids(db: AsyncSession, school_id, role: str | None) -> list[str]:
    """Who a notice is addressed to, as login user_ids.

    ``role=None`` is school-wide. ``role="staff"`` fans out to every employee
    role rather than the single membership row nobody holds. A list of roles
    ("student,parent") reaches the people of each, once each.
    """
    if role is None:
        return await members_of_school(db, school_id, role=None)
    seen: list[str] = []
    for one in audience_roles(role):
        for r in (_EMPLOYEE_ROLES if one == "staff" else (one,)):
            seen += await members_of_school(db, school_id, role=r)
    return list(dict.fromkeys(seen))


def _for_roles(targets: list[str]):
    """A role-targeted notice whose roles include any of ``targets``: the
    single-role value as it always matched, or one entry of a role list."""
    padded = func.concat(",", Announcement.audience_value, ",")
    return or_(
        Announcement.audience_value.in_(targets),
        *[padded.like(f"%,{t},%") for t in targets if t],
    )


def _shows_today(starts_on: date | None, ends_on: date | None) -> bool:
    """Whether readers see a notice today: the same window list_announcements applies."""
    today = date.today()
    return (starts_on is None or starts_on <= today) and (ends_on is None or ends_on >= today)


@router.post("/announcements", response_model=AnnouncementOut, status_code=status.HTTP_201_CREATED)
async def create_announcement(
    body: AnnouncementCreate,
    principal: Principal = Depends(_announce),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AnnouncementOut:
    payload = body.model_dump()
    # A role-targeted announcement needs a role; a school-wide one clears the value.
    if payload["audience_type"] == "school":
        payload["audience_value"] = None
    _normalise_roles(payload)
    school_id = active_school_id(principal)
    row = await AnnouncementRepository(db).create(
        school_id=school_id, author_id=principal.user_id, **payload
    )
    # A notice outside its display window today (disabled, or starting later)
    # is on nobody's board, so it must not ring anybody's bell either: the bell
    # used to announce a hidden notice and next week's notice the moment they
    # were filed (XP-049).
    if not _shows_today(row.starts_on, row.ends_on):
        return AnnouncementOut.model_validate(_ser(row))
    # Fan out a personal notification to the audience so it surfaces on the bell.
    audience = await _audience_user_ids(
        db, school_id,
        role=payload.get("audience_value") if payload["audience_type"] == "role" else None,
    )
    await notify_users(
        db, school_id=school_id, user_ids=audience, kind="announcement",
        # The bell shows text: a formatted notice rings with its words, not its tags.
        title=row.title, body=notice_html.plain_text(row.body)[:280], reference_id=row.id,
        exclude=principal.user_id,
    )
    return AnnouncementOut.model_validate(_ser(row))


@router.get("/announcements", response_model=Page[AnnouncementOut])
async def list_announcements(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[AnnouncementOut]:
    if principal.is_superadmin and principal.school_id is not None:
        # The super admin inside a school (Topbar picker) runs its notices, so
        # they see every one of them: by audience their token's role,
        # "superadmin", matched only school-wide notices and their own, so a
        # principal's notice to Students or Staff was missing from their list
        # and its counts, and could not be edited or deleted, though both
        # routes allow them. Notices outside their display window are listed
        # too; the console marks them. RLS keeps the session in the school,
        # and the explicit filter says so here as well.
        base = select(Announcement).where(Announcement.school_id == principal.school_id)
    else:
        base = _readers_announcements(principal)
    ordered = base.order_by(Announcement.is_pinned.desc(), Announcement.created_at.desc())
    rows = list((await db.execute(ordered.limit(pg.limit).offset(pg.offset))).scalars())
    total = len((await db.execute(base)).scalars().all())
    return Page.create(
        [AnnouncementOut.model_validate(_ser(r)) for r in rows], total=total, params=pg
    )


def _readers_announcements(principal: Principal):
    """What a member of the school sees on their board."""
    # Visible = school-wide, OR role-targeted at the caller's role, OR authored by me.
    role_value = principal.role.value if principal.role else ""
    # An employee notice is addressed to every employee role, not the literal
    # word "staff" — see _EMPLOYEE_ROLES.
    targets = [role_value]
    if role_value in _EMPLOYEE_ROLES:
        targets.append("staff")
    visible = or_(
        Announcement.audience_type == "school",
        (Announcement.audience_type == "role") & _for_roles(targets),
        Announcement.author_id == principal.user_id,
    )
    # Honour the display window for readers. An author still sees their own
    # notice outside it — scheduling one ahead should not look like losing it.
    today = date.today()
    in_window = and_(
        or_(Announcement.starts_on.is_(None), Announcement.starts_on <= today),
        or_(Announcement.ends_on.is_(None), Announcement.ends_on >= today),
    )
    return select(Announcement).where(
        visible, or_(in_window, Announcement.author_id == principal.user_id)
    )


@router.patch("/announcements/{announcement_id}", response_model=AnnouncementOut)
async def update_announcement(
    announcement_id: str,
    body: AnnouncementUpdate,
    principal: Principal = Depends(_announce),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AnnouncementOut:
    """Edit a posted announcement — its text, audience, pin state or display window.

    Same authorship rule as delete: the author, or an admin/principal, may edit.
    No notification is re-sent; the audience was already told about this notice,
    and correcting a typo should not ring everyone's bell a second time.
    """
    repo = AnnouncementRepository(db)
    row = await repo.get(announcement_id)
    if row is None:
        raise NotFoundError("Announcement not found")
    # Role.ADMIN was retired by tenancy rev 0005 (folded into Principal); naming
    # it here raised AttributeError, so deleting an announcement 500'd for
    # everyone — author and principal alike.
    is_admin = principal.role == Role.PRINCIPAL or principal.is_superadmin
    if str(row.author_id) != principal.user_id and not is_admin:
        raise ForbiddenError("Only the author can edit this announcement")

    payload = body.model_dump(exclude_unset=True)
    # A school-wide notice carries no role, whichever way the audience was set.
    if payload.get("audience_type") == "school":
        payload["audience_value"] = None
    _normalise_roles(payload, row.audience_type)
    for field, value in payload.items():
        setattr(row, field, value)
    # Build the response inside the transaction: the tenant session closes on
    # commit, so reading the row afterwards would fail.
    await db.flush()
    await db.refresh(row)
    return AnnouncementOut.model_validate(_ser(row))


@router.delete("/announcements/{announcement_id}", response_model=Ok)
async def delete_announcement(
    announcement_id: str,
    principal: Principal = Depends(_announce),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    repo = AnnouncementRepository(db)
    row = await repo.get(announcement_id)
    if row is None:
        raise NotFoundError("Announcement not found")
    # Only the author (or an admin/principal) may delete.
    # Role.ADMIN was retired by tenancy rev 0005 (folded into Principal); naming
    # it here raised AttributeError, so deleting an announcement 500'd for
    # everyone — author and principal alike.
    is_admin = principal.role == Role.PRINCIPAL or principal.is_superadmin
    if str(row.author_id) != principal.user_id and not is_admin:
        raise ForbiddenError("Only the author can delete this announcement")
    # The bell carries its own copy of the title and body, so a deleted notice
    # could still be read there.
    await db.execute(
        delete(Notification).where(
            Notification.kind == "announcement", Notification.reference_id == row.id
        )
    )
    await repo.delete(row)
    return Ok()
