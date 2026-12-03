"""Token lifecycle: mint access/refresh, rotate refresh, detect reuse.

Refresh-token rotation with reuse detection (OWASP-recommended):
- Each refresh use issues a NEW refresh token and revokes the old one.
- If a token that was ALREADY rotated (revoked with ``replaced_by`` set) is
  presented again, that's a theft signal → we revoke the whole token family
  (all of the user's refresh tokens).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from skolar_common.exceptions import UnauthorizedError
from skolar_common.security import TokenError, create_token, decode_token

from app.models import User
from app.repositories import RefreshTokenRepository, UserRepository
from app.settings import AuthSettings


class TokenService:
    def __init__(
        self,
        settings: AuthSettings,
        refresh_repo: RefreshTokenRepository,
        user_repo: UserRepository,
    ) -> None:
        self.s = settings
        self.refresh_repo = refresh_repo
        self.user_repo = user_repo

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

    async def create_refresh_token(self, user: User) -> str:
        expires = datetime.now(UTC) + timedelta(days=self.s.refresh_token_expire_days)
        token = create_token(
            subject=str(user.id), secret=self.s.jwt_secret_key,
            algorithm=self.s.jwt_algorithm,
            expires_delta=timedelta(days=self.s.refresh_token_expire_days),
            token_type="refresh",
        )
        jti = decode_token(token, secret=self.s.jwt_secret_key,
                           algorithms=[self.s.jwt_algorithm])["jti"]
        await self.refresh_repo.add(jti=jti, user_id=user.id, expires_at=expires)
        return token

    async def rotate(self, refresh_token: str) -> tuple[str, str]:
        """Validate a refresh token, revoke it, and issue a fresh access+refresh pair."""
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

        new_access = self.create_access_token(user)
        new_refresh = await self.create_refresh_token(user)
        new_jti = decode_token(new_refresh, secret=self.s.jwt_secret_key,
                               algorithms=[self.s.jwt_algorithm])["jti"]
        await self.refresh_repo.revoke(stored, replaced_by=new_jti)
        return new_access, new_refresh

    async def revoke_refresh(self, refresh_token: str) -> None:
        try:
            claims = decode_token(refresh_token, secret=self.s.jwt_secret_key,
                                  algorithms=[self.s.jwt_algorithm])
        except TokenError:
            return  # already invalid — nothing to revoke
        stored = await self.refresh_repo.get_by_jti(claims.get("jti", ""))
        if stored and not stored.revoked:
            await self.refresh_repo.revoke(stored)
