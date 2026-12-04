"""Token lifecycle: mint access/refresh, rotate refresh, detect reuse.

Refresh-token rotation with reuse detection (OWASP-recommended):
- Each refresh use issues a NEW refresh token and revokes the old one.
- If a token that was ALREADY rotated (revoked with ``replaced_by`` set) is
  presented again, that's a theft signal → we revoke the whole token family
  (all of the user's refresh tokens).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

import structlog
from skolar_common.auth import end_sessions
from skolar_common.exceptions import UnauthorizedError
from skolar_common.security import TokenError, create_token, decode_token
from skolar_common.sites import OTHER, Site

from app.models import User
from app.repositories import RefreshTokenRepository, UserRepository
from app.settings import AuthSettings

#: (user, site) -> the claims tying a session to that site, or None (site_binding).
Binder = Callable[[User, Site], Awaitable[dict | None]]

_log = structlog.get_logger("auth.tokens")


class TokenService:
    def __init__(
        self,
        settings: AuthSettings,
        refresh_repo: RefreshTokenRepository,
        user_repo: UserRepository,
        redis=None,
    ) -> None:
        self.s = settings
        self.refresh_repo = refresh_repo
        self.user_repo = user_repo
        # Where ended sessions are marked (skolar_common.auth.end_sessions).
        self.redis = redis

    def _access_claims(self, user: User) -> dict:
        # Identity-only claims. School context + role are added by the (Module 3)
        # context-switch flow when a membership is selected.
        return {
            "email": user.email,
            "is_superadmin": user.is_superadmin,
            "role": "superadmin" if user.is_superadmin else None,
        }

    def create_access_token(self, user: User, *, extra: dict | None = None) -> str:
        claims = {k: v for k, v in self._access_claims(user).items() if v is not None}
        if extra:
            claims.update(extra)
        return create_token(
            subject=str(user.id), secret=self.s.jwt_secret_key,
            algorithm=self.s.jwt_algorithm,
            expires_delta=timedelta(minutes=self.s.access_token_expire_minutes),
            token_type="access", extra_claims=claims,
        )

    async def create_refresh_token(self, user: User, *, extra: dict | None = None) -> str:
        """``extra`` carries a session's tie to one school's address (bnd/site),
        so every token the refresh token is later traded for keeps it."""
        expires = datetime.now(UTC) + timedelta(days=self.s.refresh_token_expire_days)
        token = create_token(
            subject=str(user.id), secret=self.s.jwt_secret_key,
            algorithm=self.s.jwt_algorithm,
            expires_delta=timedelta(days=self.s.refresh_token_expire_days),
            token_type="refresh", extra_claims=extra or None,
        )
        jti = decode_token(token, secret=self.s.jwt_secret_key,
                           algorithms=[self.s.jwt_algorithm])["jti"]
        await self.refresh_repo.add(jti=jti, user_id=user.id, expires_at=expires)
        return token

    async def rotate(
        self, refresh_token: str, *, site: Site = OTHER, binder: Binder | None = None,
    ) -> tuple[str, str]:
        """Validate a refresh token, revoke it, and issue a fresh access+refresh pair.

        A session tied to one school's address stays tied, and is refused on any
        other school's address and on the administrators'. An untied one renewed
        on a school's address becomes tied to that school, through ``binder`` —
        the same check a sign-in there makes. That is how the central sign-in
        hands a session to a school's address (website /api/hub-bind).
        """
        try:
            claims = decode_token(refresh_token, secret=self.s.jwt_secret_key,
                                  algorithms=[self.s.jwt_algorithm])
        except TokenError as exc:
            raise UnauthorizedError("Invalid refresh token") from exc

        if claims.get("type") != "refresh":
            raise UnauthorizedError("Not a refresh token")

        stored = await self.refresh_repo.get_by_jti(claims["jti"])
        if stored is None:
            raise UnauthorizedError("Unknown refresh token")

        if stored.revoked:
            # A revoked-and-rotated token being reused = theft. Nuke the family.
            if stored.replaced_by is not None:
                await self.refresh_repo.revoke_all_for_user(stored.user_id)
            raise UnauthorizedError("Refresh token has been revoked")

        user = await self.user_repo.get_by_id(stored.user_id)
        if user is None or not user.is_active:
            raise UnauthorizedError("User inactive")

        tie = {k: claims[k] for k in ("bnd", "site") if claims.get(k)}
        if tie:
            if site.kind == "admin" or (site.kind == "school" and site.slug != tie.get("site")):
                raise UnauthorizedError(
                    "This session was signed in at another address. Please sign in again here."
                )
        elif binder is not None:
            # Raises when this account may not be signed in here; the presented
            # token is then left as it was, unrevoked.
            tie = await binder(user, site) or {}

        new_access = self.create_access_token(user, extra=tie or None)
        new_refresh = await self.create_refresh_token(user, extra=tie or None)
        new_jti = decode_token(new_refresh, secret=self.s.jwt_secret_key,
                               algorithms=[self.s.jwt_algorithm])["jti"]
        await self.refresh_repo.revoke(stored, replaced_by=new_jti)
        return new_access, new_refresh

    async def end_all_sessions(self, user_id) -> None:
        """Sign the user out everywhere, now.

        Revoking the refresh tokens alone stops renewal, but every access token
        already handed out kept working until its own ``exp``: whoever had
        stolen one stayed in after the password they used was changed. The
        mark set here makes every service refuse those tokens too. Best effort
        on the Redis side, like the rate limiters: an outage there must not
        fail the password change itself.
        """
        await self.refresh_repo.revoke_all_for_user(user_id)
        if self.redis is None:
            return
        try:
            await end_sessions(self.redis, user_id)
        except Exception as exc:  # noqa: BLE001
            _log.warning("end_sessions_failed", user_id=str(user_id), error=repr(exc))

    async def revoke_refresh(self, refresh_token: str) -> None:
        try:
            claims = decode_token(refresh_token, secret=self.s.jwt_secret_key,
                                  algorithms=[self.s.jwt_algorithm])
        except TokenError:
            return  # already invalid — nothing to revoke
        stored = await self.refresh_repo.get_by_jti(claims.get("jti", ""))
        if stored and not stored.revoked:
            await self.refresh_repo.revoke(stored)
