"""Auth orchestration: register, login, OAuth/OTP sign-in, password change.

Coordinates repositories + token service. Returns domain objects; the route
layer maps them to HTTP responses (and sets cookies).
"""

from __future__ import annotations

from skolar_common.exceptions import (
    ConflictError,
    ForbiddenError,
    TooManyRequestsError,
    UnauthorizedError,
)
from skolar_common.security import hash_password, verify_password

from app.models import User
from app.repositories import UserRepository
from app.services.oauth_service import PROVIDER_LABELS, OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService


class AuthService:
    def __init__(
        self,
        *,
        users: UserRepository,
        tokens: TokenService,
        otp: OtpService,
        oauth: OAuthService,
    ) -> None:
        self.users = users
        self.tokens = tokens
        self.otp = otp
        self.oauth = oauth

    async def register(self, *, email: str, password: str, full_name: str | None) -> User:
        if await self.users.get_by_email(email):
            raise ConflictError("An account with this email already exists")
        return await self.users.create(
            email=email, hashed_password=hash_password(password),
            full_name=full_name, auth_provider="local",
        )

    async def authenticate(self, *, email: str, password: str) -> User:
        user = await self.users.get_by_email(email)
        # Constant-ish behavior: verify even when user missing to reduce enumeration.
        if user is None or user.hashed_password is None:
            hash_password("dummy")  # burn a hash cycle
            raise UnauthorizedError("Invalid email or password")
        if not verify_password(password, user.hashed_password):
            raise UnauthorizedError("Invalid email or password")
        if not user.is_active:
            raise UnauthorizedError("Account is disabled")
        return user

    async def issue_pair(self, user: User) -> tuple[str, str]:
        access = self.tokens.create_access_token(user)
        refresh = await self.tokens.create_refresh_token(user)
        return access, refresh

    async def oauth_login(self, *, provider: str, id_token: str) -> tuple[User, str, str]:
        """Sign in with a verified provider identity.

        An email match alone is NOT proof of owning an existing account. Before
        this, a provider token carrying someone's address signed straight into
        their account — the super admin's included — and any tenant admin in
        Microsoft's cloud can put any address on a user. So an existing account
        is entered only when it was itself created by this same provider and is
        not a super admin; one created with a password (auth_provider "local",
        which is every provisioned school account) keeps its password sign-in.
        """
        info = await self.oauth.verify(provider, id_token)
        label = PROVIDER_LABELS.get(info.provider, info.provider)
        user = await self.users.get_by_email(info.email)
        if user is None:
            user = await self.users.create(
                email=info.email, hashed_password=None, full_name=info.full_name,
                auth_provider=info.provider, is_verified=info.email_verified,
            )
        elif user.is_superadmin:
            raise ForbiddenError(
                f"Super admin accounts cannot sign in with {label}. "
                "Sign in with your email and password."
            )
        elif user.auth_provider != info.provider:
            raise ForbiddenError(
                f"An account with this email already exists and was not created with {label}. "
                "Sign in with your email and password."
            )
        if not user.is_active:
            raise UnauthorizedError("Account is disabled")
        access, refresh = await self.issue_pair(user)
        return user, access, refresh

    async def otp_request(self, *, identifier: str) -> None:
        """Issue a code, but only to an account that may use one.

        The caller always answers the same thing, so nothing here may raise for
        an unknown address — or for a known one (the cooldown and lock errors
        would otherwise tell the two apart).
        """
        user = await self.users.get_by_email(identifier)
        if user is None or not user.is_active or user.is_superadmin:
            return
        try:
            await self.otp.issue(identifier)
        except (UnauthorizedError, TooManyRequestsError):
            return

    async def otp_login(self, *, identifier: str, code: str) -> tuple[User, str, str]:
        if not await self.otp.verify(identifier, code):
            raise UnauthorizedError("Invalid or expired code")
        user = await self.users.get_by_email(identifier)
        # OTP signs in to an existing account only. It used to create one for
        # any address that passed (a passwordless sign-up with no other check),
        # and it never signs in a super admin.
        if user is None or not user.is_active or user.is_superadmin:
            raise UnauthorizedError("Invalid or expired code")
        access, refresh = await self.issue_pair(user)
        return user, access, refresh

    async def change_password(self, *, user: User, current: str, new: str) -> None:
        if user.hashed_password and not verify_password(current, user.hashed_password):
            raise UnauthorizedError("Current password is incorrect")
        user.hashed_password = hash_password(new)
        # Force re-login everywhere after a password change.
        await self.tokens.refresh_repo.revoke_all_for_user(user.id)

    async def reset_password(self, *, user: User, new: str) -> None:
        """Set a password from a verified reset link (the link stood in for the
        current password) and sign the account out everywhere."""
        user.hashed_password = hash_password(new)
        await self.tokens.refresh_repo.revoke_all_for_user(user.id)
