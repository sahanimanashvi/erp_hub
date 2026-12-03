"""The door in front of the demo: who is this, before they walk in.

``POST /api/auth/demo-visitor`` takes a name and an email, records the visitor,
and returns a token that says "this is visitor <id>". The website puts it on the
demo hand-off URL, the portals keep it, and every later request carries it as
``X-Skolar-Identity``. ai-service meters the AI's free credits on that subject,
so two people who signed into the same seeded demo account have two separate
allowances instead of sharing one.

The token deliberately is NOT an access token.

``principal_from_claims`` refuses anything whose ``type`` is not ``"access"``, so
minting one here would have created a credential that this unauthenticated,
public endpoint hands to anybody who types an email — a way into the API without
a password. ``type: "identity"`` cannot be used as a bearer: it names a person
for accounting and grants nothing. The portal login underneath is unchanged and
is still what actually authorises anyone.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends
from skolar_common.exceptions import ForbiddenError
from skolar_common.ratelimit import RateLimiter
from skolar_common.rbac import Principal
from skolar_common.security import create_token
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_session
from app.models import DemoVisitor
from app.schemas import DemoVisitorIn, DemoVisitorOut
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/api/auth", tags=["demo"])

#: Generous enough for a real person retyping a typo, mean enough that a script
#: cannot mint a thousand identities (and a thousand sets of credits) a minute.
_limit = RateLimiter(times=10, seconds=300, scope="demo_visitor")

#: Long enough to browse the demo without being interrupted, short enough that a
#: token found in a browser history is not useful a week later.
IDENTITY_TTL = timedelta(days=7)
IDENTITY_TOKEN_TYPE = "identity"


@router.post("/demo-visitor", response_model=DemoVisitorOut,
             dependencies=[Depends(_limit)])
async def demo_visitor(
    body: DemoVisitorIn,
    db: AsyncSession = Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> DemoVisitorOut:
    """Identify a demo visitor and mint their metering token.

    Returning visitors keep the SAME row, and therefore the same credits —
    coming back tomorrow is not a way to get four more. That is the entire point
    of keying on the email rather than handing out a random id per visit.
    """
    email = body.email.strip().lower()

    row = (await db.execute(
        select(DemoVisitor).where(func.lower(DemoVisitor.email) == email)
    )).scalar_one_or_none()

    if row is None:
        row = DemoVisitor(
            email=email,
            name=body.name.strip(),
            phone=(body.phone or "").strip() or None,
            school_name=(body.school_name or "").strip() or None,
            source=body.source if body.source in ("form", "google") else "form",
        )
        db.add(row)
        await db.flush()
    else:
        row.visits += 1
        row.last_seen_at = func.now()
        # Later visits may fill in what the first one skipped, but must not blank
        # out what we already know.
        row.name = body.name.strip() or row.name
        row.phone = (body.phone or "").strip() or row.phone
        row.school_name = (body.school_name or "").strip() or row.school_name
        await db.flush()

    token = create_token(
        subject=f"visitor:{row.id}",
        secret=settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
        expires_delta=IDENTITY_TTL,
        token_type=IDENTITY_TOKEN_TYPE,
        extra_claims={"email": row.email, "name": row.name},
    )
    await db.commit()

    return DemoVisitorOut(
        identity_token=token,
        visitor_id=str(row.id),
        name=row.name,
        email=row.email,
        returning=row.visits > 1,
        expires_in=int(IDENTITY_TTL.total_seconds()),
    )


@router.get("/demo-visitors")
async def list_demo_visitors(
    limit: int = 100,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_session),
) -> dict:
    """Who has been trying the demo.

    Super-admin only: this is a list of named people with their contact details,
    and it spans every school, so it does not belong to any one principal.
    """
    if not principal.is_superadmin:
        raise ForbiddenError("Demo visitors are visible to platform admins only")

    limit = min(max(limit, 1), 500)
    rows = (await db.execute(
        select(DemoVisitor).order_by(DemoVisitor.last_seen_at.desc()).limit(limit)
    )).scalars().all()
    total = await db.scalar(select(func.count()).select_from(DemoVisitor))

    return {
        "total": int(total or 0),
        "visitors": [
            {
                "id": str(r.id),
                "name": r.name,
                "email": r.email,
                "phone": r.phone,
                "school_name": r.school_name,
                "source": r.source,
                "visits": r.visits,
                "first_seen": r.created_at.isoformat() if r.created_at else None,
                "last_seen": r.last_seen_at.isoformat() if r.last_seen_at else None,
            }
            for r in rows
        ],
    }
