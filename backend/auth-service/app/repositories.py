"""Data-access layer. Services talk to repositories, never to the ORM directly."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import RefreshToken, User


class UserRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_by_email(self, email: str) -> User | None:
        res = await self.session.execute(
            select(User).where(User.email == email.lower())
        )
        return res.scalar_one_or_none()

    async def get_by_id(self, user_id: str | uuid.UUID) -> User | None:
        return await self.session.get(User, user_id)

    async def get_many(self, user_ids: list[str | uuid.UUID]) -> list[User]:
        """Resolve a batch of ids in one query. Ids that aren't valid uuids or
        don't exist are simply not in the result — the caller is joining, not
        validating."""
        parsed: list[uuid.UUID] = []
        for raw in user_ids:
            try:
                parsed.append(raw if isinstance(raw, uuid.UUID) else uuid.UUID(str(raw)))
            except (ValueError, AttributeError, TypeError):
                continue
        if not parsed:
            return []
        res = await self.session.execute(select(User).where(User.id.in_(parsed)))
        return list(res.scalars())

    async def create(self, **kwargs) -> User:
        if "email" in kwargs and kwargs["email"]:
            kwargs["email"] = kwargs["email"].lower()
        user = User(**kwargs)
        self.session.add(user)
        await self.session.flush()
        return user

    async def set_password(self, user: User, hashed_password: str) -> None:
        user.hashed_password = hashed_password
        self.session.add(user)
        await self.session.flush()

    async def claim_totp_step(self, user: User, step: int) -> bool:
        """Record ``step`` as the last authenticator code accepted, unless another
        sign-in has recorded it (or a later one) since this one read the row.

        One compare-and-set UPDATE. Two requests carrying the same code both
        read the old ``totp_last_step``, and setting the attribute let both
        through: one code opened two sessions. Postgres re-checks the WHERE
        against the row the first request wrote, so the second updates nothing
        and gets False. The loaded ``user`` is updated in place.
        """
        res = await self.session.execute(
            update(User)
            .where(User.id == user.id,
                   or_(User.totp_last_step.is_(None), User.totp_last_step < step))
            .values(totp_last_step=step)
        )
        return res.rowcount == 1

    async def set_email(self, user: User, email: str) -> None:
        user.email = email.strip().lower()
        self.session.add(user)
        await self.session.flush()


class RefreshTokenRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def add(self, *, jti: str, user_id: uuid.UUID, expires_at: datetime) -> RefreshToken:
        token = RefreshToken(jti=jti, user_id=user_id, expires_at=expires_at)
        self.session.add(token)
        await self.session.flush()
        return token

    async def get_by_jti(self, jti: str) -> RefreshToken | None:
        res = await self.session.execute(
            select(RefreshToken).where(RefreshToken.jti == jti)
        )
        return res.scalar_one_or_none()

    async def revoke(self, token: RefreshToken, *, replaced_by: str | None = None) -> None:
        token.revoked = True
        token.replaced_by = replaced_by
        await self.session.flush()

    async def revoke_all_for_user(self, user_id: uuid.UUID) -> None:
        res = await self.session.execute(
            select(RefreshToken).where(
                RefreshToken.user_id == user_id, RefreshToken.revoked.is_(False)
            )
        )
        for token in res.scalars():
            token.revoked = True
        await self.session.flush()
