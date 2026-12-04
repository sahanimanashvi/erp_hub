"""Reusable FastAPI auth dependencies — token → Principal → permission checks.

Every service (and the gateway) builds its dependencies from the SAME code here,
so authorization behaves identically everywhere. Services call
``build_auth(secret, algorithm)`` once and expose the returned dependencies.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Any

import structlog
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .exceptions import ForbiddenError, UnauthorizedError
from .rbac import Permission, Principal, Role
from .security import SESSIONS_ENDED_TTL, TokenError, decode_token, sessions_ended_key

_bearer = HTTPBearer(auto_error=False)
_log = structlog.get_logger("auth")
# The methods the access_token cookie alone may authenticate (current_principal).
_COOKIE_METHODS = frozenset({"GET", "HEAD"})


# Ending a user's sessions early.
#
# An access token is signed and carries its own ``exp``; until then every
# service accepted it whatever had happened to the account since. A password
# change, a password reset or a cleared authenticator revoked the refresh
# tokens but left each access token already handed out (and, before the school
# switch stopped extending them, every token traded from it) working.
# ``end_sessions`` records the second a user's sessions ended, and
# ``current_principal`` refuses any token of theirs issued before it.
#
# It lives in Redis, not in a table: it only has to outlive the longest access
# token (SESSIONS_ENDED_TTL), and every service already has Redis and checks it
# here, so there is no migration and nothing to change per service. Like the
# rate limiters it fails open: a Redis outage must not sign everyone out.
async def end_sessions(redis, user_id: Any) -> None:
    """Refuse every access token ``user_id`` holds right now, in every service."""
    await redis.set(sessions_ended_key(user_id), str(int(time.time())), ex=SESSIONS_ENDED_TTL)


async def _issued_before_sessions_ended(request: Request, claims: dict[str, Any]) -> bool:
    state = getattr(getattr(request, "app", None), "state", None)
    redis = getattr(state, "redis", None)
    if redis is None:
        return False
    try:
        ended = await redis.get(sessions_ended_key(claims.get("sub")))
        # ``iat`` is whole seconds, and so is the mark: a token issued in the
        # same second as the change still passes, so signing in again straight
        # after a password change is never refused.
        return ended is not None and int(claims.get("iat") or 0) < int(ended)
    except Exception:  # noqa: BLE001 — fail open, as the rate limiters do
        _log.warning("sessions_ended_check_unavailable")
        return False

# The ``module.action`` keys pages and ``can_access`` use, and the Permission
# each one is enforced as. The principal portal's usePermissions()
# (frontend/website/portals/principal/lib/permissions.tsx) mirrors this map for
# what it shows; keep the two in step.
KEY_TO_PERMISSION: dict[str, Permission] = {
    "students.view": Permission.STUDENT_READ,
    "students.create": Permission.STUDENT_WRITE,
    "students.edit": Permission.STUDENT_WRITE,
    "staff.view": Permission.STAFF_READ,
    "staff.create": Permission.STAFF_WRITE,
    "staff.edit": Permission.STAFF_WRITE,
    "users.view": Permission.USER_READ,
    "exams.edit": Permission.LMS_MANAGE,
    # The Reports engine: one permission for viewing, exporting and setting up
    # schedules and saved reports, as the portal's Reports pages gate it.
    "reports.view": Permission.ANALYTICS_VIEW,
    "reports.export": Permission.ANALYTICS_VIEW,
    "reports.configure": Permission.ANALYTICS_VIEW,
}


def principal_from_claims(claims: dict[str, Any]) -> Principal:
    """Build a Principal from verified access-token claims.

    Expected claims: sub (user_id), optional sch (school_id), optional role,
    optional perms (list of permission strings).
    """
    if claims.get("type") != "access":
        raise UnauthorizedError("Not an access token")

    role_raw = claims.get("role")
    # A system role maps to the Role enum; a custom school role does not — keep its
    # raw key so downstream code can still read it (fine-grained RBAC).
    role = Role(role_raw) if role_raw in Role._value2member_map_ else None
    perms = frozenset(
        Permission(p) for p in claims.get("perms", []) if p in Permission._value2member_map_
    )
    return Principal(
        user_id=str(claims["sub"]),
        school_id=claims.get("sch"),
        role=role,
        role_key=str(role_raw) if role_raw else None,
        permissions=perms,
        email=claims.get("email"),
        impersonator=str(claims["imp"]) if claims.get("imp") else None,
        bound_school=str(claims["bnd"]) if claims.get("bnd") else None,
        site=str(claims["site"]) if claims.get("site") else None,
        expires_at=int(claims["exp"]) if claims.get("exp") is not None else None,
    )


@dataclass(frozen=True, slots=True)
class AuthDeps:
    """Bundle of dependencies a service mounts on its routes."""

    current_principal: Callable[..., Coroutine[Any, Any, Principal]]
    require: Callable[..., Callable[..., Coroutine[Any, Any, Principal]]]
    require_roles: Callable[..., Callable[..., Coroutine[Any, Any, Principal]]]
    require_tenant: Callable[..., Coroutine[Any, Any, Principal]]
    can_access: Callable[..., Callable[..., Coroutine[Any, Any, Principal]]]


def build_auth(*, secret: str, algorithm: str) -> AuthDeps:
    async def current_principal(
        request: Request,
        creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    ) -> Principal:
        # Prefer the Authorization header. The httpOnly cookie is taken only for
        # GET and HEAD: what a browser fetches by itself, an <img src> or a
        # download link to /api/files/... A cookie also rides along on a request
        # another page makes, and SameSite=Lax lets every page on the same site
        # (any *.skolarbot.com address) send it, so a POST, PUT, PATCH or
        # DELETE carried by the cookie alone could be one the user never made.
        # Those need the header, which only the portals' own code attaches
        # (packages/shared-api apiFetch does on every call).
        token = creds.credentials if creds else None
        if not token and request.method in _COOKIE_METHODS:
            token = request.cookies.get("access_token")
        if not token:
            raise UnauthorizedError("Missing bearer token")
        try:
            claims = decode_token(token, secret=secret, algorithms=[algorithm])
        except TokenError as exc:
            raise UnauthorizedError("Invalid or expired token") from exc
        principal = principal_from_claims(claims)
        if await _issued_before_sessions_ended(request, claims):
            raise UnauthorizedError("This session has ended. Please sign in again.")
        return principal

    def require(*perms: Permission):
        async def dep(principal: Principal = Depends(current_principal)) -> Principal:
            if not all(principal.has(p) for p in perms):
                raise ForbiddenError("Insufficient permissions")
            return principal

        return dep

    def require_roles(*roles: Role):
        async def dep(principal: Principal = Depends(current_principal)) -> Principal:
            if principal.role not in roles:
                raise ForbiddenError("Role not permitted")
            return principal

        return dep

    async def require_tenant(
        principal: Principal = Depends(current_principal),
    ) -> Principal:
        if not principal.has_tenant_context:
            raise ForbiddenError("No active school context selected")
        return principal

    def can_access(permission: str, *, scoped: bool = True):
        """Route guard for a ``module.action`` key, enforced as the server
        Permission it stands for (``KEY_TO_PERMISSION``).

        This used to check only that the caller had a school context and ignore
        ``permission``, so every member of a school (parents and students
        included) could run, export and schedule the school's reports. Now the
        key must map to a Permission the caller holds (their role's, or what
        their token's office grant adds); a super admin holds them all and needs
        no school. A key with no mapping fails here, at import, rather than
        letting everyone through. ``scoped`` is accepted for call-site
        compatibility; record scope is RLS's job.
        """
        try:
            needed = KEY_TO_PERMISSION[permission]
        except KeyError:
            raise ValueError(
                f"can_access({permission!r}): no Permission is mapped to this key "
                "(skolar_common.auth.KEY_TO_PERMISSION)"
            ) from None

        async def dep(principal: Principal = Depends(current_principal)) -> Principal:
            if principal.is_superadmin:
                return principal
            if not principal.has_tenant_context:
                raise ForbiddenError("No active school context selected")
            if not principal.has(needed):
                raise ForbiddenError("Insufficient permissions")
            return principal

        return dep

    return AuthDeps(
        current_principal=current_principal,
        require=require,
        require_roles=require_roles,
        require_tenant=require_tenant,
        can_access=can_access,
    )
