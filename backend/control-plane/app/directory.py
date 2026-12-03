"""The school directory: keeping cp_schools and the school servers in step.

Direction of truth:
* a school's existence, name, slug, status and head-counts come UP from its
  server (``sync``) — the server is where the school actually lives;
* its plan, subscription, AI policy and ERP modules go DOWN from here (``push``) — the
  control plane is where they are decided.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import cells, policy
from app.models import CpSchool, Deployment, Plan


async def _plan(db: AsyncSession, code: str | None) -> Plan:
    plan = await db.get(Plan, code) if code else None
    return (
        plan
        or await db.get(Plan, "basic")
        or (await db.execute(select(Plan).limit(1))).scalar_one()
    )


async def push(
    db: AsyncSession, school: CpSchool, *, actor: dict | None = None, status: str | None = None
) -> bool:
    """Send the school's plan, AI policy and modules to its server. Records the outcome.

    The status goes down only when ``status`` is given — a super admin changing
    it on purpose. ``school.status`` is this directory's copy from the last sync,
    and pushing it with every plan or subscription save put a days-old
    "archived" back over a live school (SA-007). The server answers with the
    school as it is now; its status is taken, as in ``sync``, and the AI policy
    sent again if the stale copy got it wrong.
    """
    d = await db.get(Deployment, school.deployment_id)
    plan = await _plan(db, school.plan_code)
    pol = policy.effective(plan=plan, school=school).as_push()
    body = {
        "plan": school.plan_code,
        "ai_policy": pol,
        "modules": policy.modules_for(plan),
    }
    if status is not None:
        body["status"] = status
    path = f"/schools/{school.school_id}"
    try:
        live = await cells.call(d, "PATCH", path, actor=actor, json=body)
        if live and live.get("status") and live["status"] != school.status:
            school.status = live["status"]
            wanted = policy.effective(plan=plan, school=school).as_push()
            if wanted != pol:
                await cells.call(d, "PATCH", path, actor=actor, json={"ai_policy": wanted})
        school.pushed_at, school.push_error = datetime.now(UTC), None
        ok = True
    except cells.CellError as exc:
        school.push_error = str(exc)[:1000]
        ok = False
    await db.flush()
    return ok


async def sync(db: AsyncSession, d: Deployment, *, actor: dict | None = None) -> dict:
    """Pull a server's schools into the directory; push policy where it differs."""
    rows = await cells.call(d, "GET", "/schools")
    now = datetime.now(UTC)
    added = updated = pushed = 0
    for r in rows or []:
        sid = uuid.UUID(r["id"])
        s = await db.get(CpSchool, sid)
        if s is None:
            # A slug is unique platform-wide; a clash means the same slug was
            # created on two servers, which needs a person to look at it.
            clash = (
                await db.execute(select(CpSchool).where(CpSchool.slug == r["slug"]))
            ).scalar_one_or_none()
            if clash is not None:
                continue
            plan = await _plan(db, r.get("plan"))
            s = CpSchool(
                school_id=sid,
                deployment_id=d.id,
                slug=r["slug"],
                name=r["name"],
                status=r.get("status") or "active",
                plan_code=plan.code,
                subscription_status="trialing" if r.get("status") == "trial" else "active",
            )
            db.add(s)
            added += 1
        elif s.deployment_id != d.id:
            # Moved to another server (restored there from a backup).
            s.deployment_id = d.id
            updated += 1
        s.name, s.slug = r["name"], r["slug"]
        # Status is also set on the server itself (the Schools page suspends a
        # school there), so the server's word is taken; plan and AI policy are
        # the control plane's to decide.
        s.status = r.get("status") or s.status
        s.students, s.staff = int(r.get("students") or 0), int(r.get("staff") or 0)
        s.synced_at = now
        await db.flush()
        plan = await _plan(db, s.plan_code)
        wanted = policy.effective(plan=plan, school=s).as_push()
        stale = (
            r.get("ai_policy") != wanted
            or r.get("plan") != s.plan_code
            or r.get("modules") != policy.modules_for(plan)
        )
        if stale and await push(db, s, actor=actor):
            pushed += 1
    d.last_seen_at = now
    await db.flush()
    return {"schools": len(rows or []), "added": added, "moved": updated, "pushed": pushed}


__all__ = ["push", "sync"]
