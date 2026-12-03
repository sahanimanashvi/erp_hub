"""Data-access layer for tenancy. All queries run under the RLS-scoped session."""

from __future__ import annotations

import uuid
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ActivityLog, Membership, School


class SchoolRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(
        self, *, name: str, slug: str, plan: str = "basic", status: str = "active",
        phone: str | None = None, city: str | None = None, address: str | None = None,
        institution_type: str = "school", board: str | None = None,
    ) -> School:
        school = School(
            name=name, slug=slug, plan=plan, status=status,
            phone=phone, city=city, address=address, institution_type=institution_type,
            board=board,
        )
        self.session.add(school)
        await self.session.flush()
        return school

    async def counts(self) -> tuple[int, int]:
        """(live tenants, active tenants).

        Archived tenants are soft-deleted, so they are excluded from BOTH. The
        platform dashboard used to label the raw table count "Total Schools — on
        the platform", which counted deleted tenants as live ones and put it
        permanently at odds with the directory.
        """
        total = await self.session.scalar(
            select(func.count()).select_from(School).where(School.status != "archived")
        ) or 0
        active = await self.session.scalar(
            select(func.count()).select_from(School).where(School.status == "active")
        ) or 0
        return int(total), int(active)

    async def archived_count(self) -> int:
        return int(await self.session.scalar(
            select(func.count()).select_from(School).where(School.status == "archived")
        ) or 0)

    async def get(self, school_id: str | uuid.UUID) -> School | None:
        return await self.session.get(School, school_id)

    async def get_by_slug(self, slug: str) -> School | None:
        res = await self.session.execute(select(School).where(School.slug == slug))
        return res.scalar_one_or_none()

    async def list_all(self) -> list[School]:
        res = await self.session.execute(select(School).order_by(School.created_at.desc()))
        return list(res.scalars())

    async def list_paginated(
        self, *, limit: int, offset: int, include_archived: bool = True,
        status: str | None = None,
    ) -> tuple[list[School], int]:
        """One page of tenants.

        ``include_archived=False`` drops soft-deleted tenants, which is what
        every screen that says "schools on the platform" actually means. The
        default stays inclusive so an operator can still find an archived tenant
        to restore.
        """
        base = select(School)
        if status:
            base = base.where(School.status == status)
        elif not include_archived:
            base = base.where(School.status != "archived")
        total = await self.session.scalar(select(func.count()).select_from(base.subquery()))
        # The id breaks ties: the directory reads every page in turn, and schools
        # created in the same instant (a CSV import) could otherwise swap places
        # between two page reads, so one was listed twice and another never.
        res = await self.session.execute(
            base.order_by(School.created_at.desc(), School.id).limit(limit).offset(offset)
        )
        return list(res.scalars()), int(total or 0)


class MembershipRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(
        self, *, user_id: uuid.UUID, school_id: uuid.UUID, role: str, status: str = "active"
    ) -> Membership:
        # `status` defaults to active, which is what every existing caller means;
        # an invitation is created as "invited" until it is accepted.
        m = Membership(user_id=user_id, school_id=school_id, role=role, status=status)
        self.session.add(m)
        await self.session.flush()
        return m

    async def get(self, membership_id: str | uuid.UUID) -> Membership | None:
        return await self.session.get(Membership, membership_id)

    async def get_for_user_school(
        self, *, user_id: uuid.UUID, school_id: uuid.UUID, role: str | None = None
    ) -> Membership | None:
        # A user may hold multiple memberships in one school (multiple roles), so
        # this must not assume a single row — ``scalar_one_or_none`` would raise
        # ``MultipleResultsFound`` (a 500) on a context switch. Filter by role when
        # one is requested; otherwise prefer an active membership deterministically.
        q = select(Membership).where(
            Membership.user_id == user_id, Membership.school_id == school_id
        )
        if role is not None:
            q = q.where(Membership.role == role)
        memberships = list((await self.session.execute(q)).scalars())
        if not memberships:
            return None
        active = [m for m in memberships if m.status == "active"]
        return (active or memberships)[0]

    async def list_for_school(self, school_id: uuid.UUID) -> list[Membership]:
        res = await self.session.execute(
            select(Membership).where(Membership.school_id == school_id)
        )
        return list(res.scalars())

    async def list_for_school_paginated(
        self, school_id: uuid.UUID, *, limit: int, offset: int
    ) -> tuple[list[Membership], int]:
        base = select(Membership).where(Membership.school_id == school_id)
        total = await self.session.scalar(
            select(func.count()).select_from(base.subquery())
        )
        res = await self.session.execute(
            base.order_by(Membership.created_at.desc()).limit(limit).offset(offset)
        )
        return list(res.scalars()), int(total or 0)

    async def counts_by_school(self, school_ids: list[uuid.UUID]) -> dict[str, int]:
        """How many people hold a role in each of these schools, in one query."""
        if not school_ids:
            return {}
        res = await self.session.execute(
            select(Membership.school_id, func.count())
            .where(Membership.school_id.in_(school_ids))
            .group_by(Membership.school_id)
        )
        return {str(sid): int(n) for sid, n in res.all()}

    async def owners_by_school(self, school_ids: list[uuid.UUID]) -> dict[str, uuid.UUID]:
        """The principal who owns each school, in one query.

        A school should have exactly one principal; where a tenant somehow has
        several, the earliest one is treated as the owner so the directory does
        not flip between them between page loads.
        """
        if not school_ids:
            return {}
        res = await self.session.execute(
            select(Membership.school_id, Membership.user_id)
            .where(
                Membership.school_id.in_(school_ids),
                Membership.role == "principal",
                Membership.status == "active",
            )
            .order_by(Membership.school_id, Membership.created_at.asc())
        )
        out: dict[str, uuid.UUID] = {}
        for sid, uid in res.all():
            out.setdefault(str(sid), uid)
        return out

    async def list_for_user(self, user_id: uuid.UUID) -> list[Membership]:
        res = await self.session.execute(
            select(Membership).where(Membership.user_id == user_id)
        )
        return list(res.scalars())

    async def delete(self, membership: Membership) -> None:
        await self.session.delete(membership)
        await self.session.flush()


class ActivityLogRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def record(
        self, *, actor_user_id, actor_email, action: str,
        target_type: str | None = None, target_id: str | None = None, detail: dict | None = None,
    ) -> ActivityLog:
        log = ActivityLog(
            actor_user_id=uuid.UUID(actor_user_id) if actor_user_id else None,
            actor_email=actor_email, action=action,
            target_type=target_type, target_id=target_id, detail=detail,
        )
        self.session.add(log)
        await self.session.flush()
        return log

    async def list_paginated(
        self, *, limit: int, offset: int, q: str | None = None,
        actions: list[str] | None = None, date_from: date | None = None, date_to: date | None = None,
    ) -> tuple[list[ActivityLog], int]:
        """One page of the log, newest first, with the total that matched.

        The filters run here rather than in the caller: the Security page and
        the reports used to fetch the newest 100 rows and filter those, so a
        search or a date range silently covered whatever fitted in one page."""
        conds = activity_conditions(q=q, actions=actions, date_from=date_from, date_to=date_to)
        total = await self.session.scalar(select(func.count()).select_from(ActivityLog).where(*conds)) or 0
        res = await self.session.execute(
            select(ActivityLog).where(*conds)
            .order_by(ActivityLog.created_at.desc(), ActivityLog.id.desc()).limit(limit).offset(offset)
        )
        return list(res.scalars()), int(total)

    async def stats(self, *, since: datetime) -> dict[str, int]:
        """Whole-log figures for the Security page's cards, which used to be
        counted from the 100 rows it had loaded. ``since`` is the start of the
        reader's "today": only the browser knows its own midnight."""
        row = (await self.session.execute(select(
            func.count(),
            func.count().filter(ActivityLog.created_at >= since),
            func.count(func.distinct(ActivityLog.actor_email)),
            func.count(func.distinct(func.split_part(ActivityLog.action, ".", 1))),
        ).select_from(ActivityLog))).one()
        return {"total": int(row[0] or 0), "today": int(row[1] or 0),
                "actors": int(row[2] or 0), "areas": int(row[3] or 0)}


def activity_conditions(
    *, q: str | None = None, actions: list[str] | None = None,
    date_from: date | None = None, date_to: date | None = None,
) -> list:
    """WHERE clauses for an activity-log query.

    ``q`` is a case-insensitive substring of the action, actor, target type or
    target id — what the Security page's search box promises. ``%`` and ``_``
    in it are literal (autoescape), so a search cannot become a pattern.
    The dates are whole UTC days, both inclusive: the same days the reports'
    date filter compared (the first ten characters of the UTC timestamp)."""
    conds: list = []
    needle = (q or "").strip()
    if needle:
        conds.append(or_(*(
            col.icontains(needle, autoescape=True)
            for col in (ActivityLog.action, ActivityLog.actor_email, ActivityLog.target_type, ActivityLog.target_id)
        )))
    wanted = [a.strip() for a in (actions or []) if a and a.strip()]
    if wanted:
        conds.append(ActivityLog.action.in_(wanted))
    if date_from:
        conds.append(ActivityLog.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        conds.append(ActivityLog.created_at < datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=timezone.utc))
    return conds


async def members_count(session: AsyncSession) -> int:
    return int(await session.scalar(select(func.count()).select_from(Membership)) or 0)


async def people_count(session: AsyncSession) -> int:
    """Distinct PEOPLE holding a role somewhere, not memberships.

    Someone who is a principal at one school and a parent at another is one
    person and two memberships. The dashboard labelled the membership count
    "Platform Users — across all tenants", which double-counts them.
    """
    return int(await session.scalar(
        select(func.count(func.distinct(Membership.user_id))).select_from(Membership)
    ) or 0)
