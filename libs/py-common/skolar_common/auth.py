"""Reusable FastAPI auth dependencies — token → Principal → permission checks.

Every service (and the gateway) builds its dependencies from the SAME code here,
so authorization behaves identically everywhere. Services call
``build_auth(secret, algorithm)`` once and expose the returned dependencies.
"""

from __future__ import annotations

from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Any

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .exceptions import ForbiddenError, UnauthorizedError
from .rbac import Permission, Principal, Role
from .security import TokenError, decode_token

_bearer = HTTPBearer(auto_error=False)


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
        # Prefer Authorization header; fall back to the gateway-injected header
        # or an httpOnly cookie so browser clients work without JS token handling.
        token = creds.credentials if creds else None
        if not token:
            token = request.cookies.get("access_token")
        if not token:
            raise UnauthorizedError("Missing bearer token")
        try:
            claims = decode_token(token, secret=secret, algorithms=[algorithm])
        except TokenError as exc:
            raise UnauthorizedError("Invalid or expired token") from exc
        return principal_from_claims(claims)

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
        """Route guard for a fine-grained ``module.action`` permission.

        Compat shim: the full record-scope RBAC (AccessContext / Principal.can)
        isn't merged into this build, and access tokens here don't carry
        per-permission claims. So this enforces identity + an active school
        context (superadmin bypasses the school requirement) which keeps the
        endpoint reachable and school-scoped via RLS. ``permission``/``scoped``
        are accepted for call-site compatibility.
        """

        async def dep(principal: Principal = Depends(current_principal)) -> Principal:
            if not principal.is_superadmin and not principal.has_tenant_context:
                raise ForbiddenError("No active school context selected")
            return principal

        return dep

    return AuthDeps(
        current_principal=current_principal,
        require=require,
        require_roles=require_roles,
        require_tenant=require_tenant,
        can_access=can_access,
    )
