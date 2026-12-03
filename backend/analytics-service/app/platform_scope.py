"""A platform-scope token for the super admin's platform-wide figures.

The super admin's Topbar picker swaps their token for one carrying the chosen
school (``sch``) so school pages act inside it. /api/analytics/platform forwarded
that token as it was, and every downstream service scoped its answer by it:
payments kept RLS on and summed one school's money, while tenancy's counts did
not, so picking a school moved two of the Dashboard's five cards and left the
rest platform-wide (BUG-008). The Dashboard is always platform-wide, so the
fan-out goes out under the same identity without the school: what a refresh
would have handed this super admin anyway.
"""

from __future__ import annotations

from datetime import timedelta

from skolar_common.rbac import Principal
from skolar_common.security import create_token

from app.settings import AnalyticsSettings

# Long enough for one dashboard fan-out (each call has a 10s timeout, one retry).
_TTL = timedelta(minutes=2)


def platform_token(settings: AnalyticsSettings, principal: Principal, token: str) -> str:
    """``token`` unchanged when it already has no school; else the same super
    admin without one. Callers must have checked ``principal.is_superadmin``."""
    if not principal.school_id:
        return token
    # A real check, not an assert: asserts vanish under ``python -O``.
    if not principal.is_superadmin:
        raise PermissionError("Only a super admin may be given platform scope.")
    claims: dict = {"role": "superadmin", "is_superadmin": True}
    if principal.email:
        claims["email"] = principal.email
    return create_token(
        subject=principal.user_id, secret=settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm, expires_delta=_TTL,
        token_type="access", extra_claims=claims,
    )
