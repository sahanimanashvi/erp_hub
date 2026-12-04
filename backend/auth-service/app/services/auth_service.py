"""Auth orchestration: register, login, OAuth/OTP sign-in, password change.

Coordinates repositories + token service. Returns domain objects; the route
layer maps them to HTTP responses (and sets cookies).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from skolar_common.exceptions import (
    ConflictError,
    ForbiddenError,
    TooManyRequestsError,
    UnauthorizedError,
)
from skolar_common.security import hash_password, verify_password

from app.models import User
from app.repositories import UserRepository
from app.services import two_factor
from app.services.oauth_service import PROVIDER_LABELS, OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService

#: user -> the claims tying a new session to the address it is made on (site_binding).
Binder = Callable[[User], Awaitable[dict | None]]


class AuthService:
    def __init__(
        self,
        *,
        users: UserRepository,
        tokens: TokenService,
        otp: OtpService,
        oauth: OAuthService,
        require_admin_2fa: bool = False,
    ) -> None:
        self.users = users
        self.tokens = tokens
        self.otp = otp
        self.oauth = oauth
        self.require_admin_2fa = require_admin_2fa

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

    async def issue_pair(
        self, user: User, *, binding: dict | None = None, second_factor: bool = False,
    ) -> tuple[str, str]:
        """``binding`` ties the session to one school's address (app/site_binding.py).

        Every sign-in path ends here, so this is where an account that needs an
        authenticator code is held to it: only the code step
        (``/api/auth/login/2fa``) passes ``second_factor``. One-time codes and
        Google/Microsoft sign-in would otherwise skip it.
        """
        if not second_factor and two_factor.needed(user, require_admin=self.require_admin_2fa):
            raise UnauthorizedError(
                "This account signs in with its password and a code from its authenticator app."
            )
        access = self.tokens.create_access_token(user, extra=binding)
        refresh = await self.tokens.create_refresh_token(user, extra=binding)
        return access, refresh

    async def oauth_login(
        self, *, provider: str, id_token: str, binder: Binder | None = None,
    ) -> tuple[User, str, str]:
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
        binding = await binder(user) if binder else None
        access, refresh = await self.issue_pair(user, binding=binding)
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

    async def otp_login(
        self, *, identifier: str, code: str, binder: Binder | None = None,
    ) -> tuple[User, str, str]:
        if not await self.otp.verify(identifier, code):
            raise UnauthorizedError("Invalid or expired code")
        user = await self.users.get_by_email(identifier)
        # OTP signs in to an existing account only. It used to create one for
        # any address that passed (a passwordless sign-up with no other check),
        # and it never signs in a super admin.
        if user is None or not user.is_active or user.is_superadmin:
            raise UnauthorizedError("Invalid or expired code")
        binding = await binder(user) if binder else None
        access, refresh = await self.issue_pair(user, binding=binding)
        return user, access, refresh

    async def change_password(self, *, user: User, current: str, new: str) -> None:
        # A login with no password yet (Google or Microsoft sign-in) used to get
        # one here from any access token, with no current password to check:
        # whoever held a token for it, a stolen one or a principal's "Log in as"
        # session, could set one and keep the account. The first password comes
        # from a reset link mailed to the login's own address instead.
        if not user.hashed_password:
            raise ForbiddenError(
                "This account has no password yet. Use 'Forgot password' on the "
                "sign-in page to set one."
            )
        if not verify_password(current, user.hashed_password):
            raise UnauthorizedError("Current password is incorrect")
        user.hashed_password = hash_password(new)
        # Force re-login everywhere after a password change: no refresh token
        # renews, and no access token already out is accepted any more.
        await self.tokens.end_all_sessions(user.id)

    async def reset_password(self, *, user: User, new: str) -> None:
        """Set a password from a verified reset link (the link stood in for the
        current password) and sign the account out everywhere."""
        user.hashed_password = hash_password(new)
        await self.tokens.end_all_sessions(user.id)
