"""Auth HTTP routes. Thin controllers: validate → call service → shape response.

Mounted at /api/auth so the gateway can forward /api/auth/* transparently.
"""

from __future__ import annotations

from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import text
from skolar_common.database import enter_platform_scope
from skolar_common.exceptions import NotFoundError, UnauthorizedError
from skolar_common.ratelimit import FailureLimiter, RateLimiter
from skolar_common.rbac import Principal
from skolar_common.security import hash_password

from app.api.cookies import REFRESH_COOKIE, clear_auth_cookies, set_auth_cookies
from app.api.deps import (
    current_principal,
    get_auth_service,
    get_redis,
    get_session,
    get_session_factory,
)
from app.repositories import UserRepository
from app.schemas import (
    ChangePasswordRequest,
    LoginByIdRequest,
    LoginRequest,
    MessageOut,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
    UserOut,
)
from app.services.audit import record_auth_event, record_auth_event_isolated
from app.services.auth_service import AuthService
from app.services.email import send_password_reset_link_email
from app.services.password_reset import (
    RESET_TTL_SECONDS,
    PasswordResetService,
    password_fingerprint,
)
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Credential endpoints are attack surfaces.
#
# Sign-in used to be capped at 5 requests a minute per IP, successes included.
# That is what put "Rate limit exceeded" on the demo screen — a visitor opening
# four portals in a row, every password correct — and it would lock out a
# school whose staff all sign in from one Wi-Fi at 8am. Guessing is what needs
# stopping, so wrong passwords are what is counted (see FailureLimiter): 20 per
# IP in 5 minutes, 10 per account in 15. The flood cap stays, far above what
# people signing in ever reach, for scripts hammering the route.
_login_limit = RateLimiter(times=60, seconds=60, scope="login")
_login_failures = FailureLimiter(
    scope="login", ip_failures=20, ip_seconds=300,
    account_failures=10, account_seconds=900,
)
_register_limit = RateLimiter(times=3, seconds=60, scope="register")
_forgot_limit = RateLimiter(times=3, seconds=60, scope="forgot")
# Guessing a 256-bit token is hopeless, but a script hammering the route is not
# something to serve at full speed either.
_reset_limit = RateLimiter(times=10, seconds=60, scope="reset")


async def optional_principal(request: Request) -> Principal | None:
    """The caller, when they present a valid token — otherwise None.

    Sign-out must work from a session whose access token has already lapsed, so
    this cannot be ``current_principal``: that raises, and a 401 on logout would
    strand the user with cookies still set. We take the identity when it is
    there so the audit row names someone, and record nothing when it is not.
    """
    header = request.headers.get("authorization") or ""
    if not header.lower().startswith("bearer "):
        return None
    try:
        from skolar_common.auth import principal_from_claims
        from skolar_common.security import decode_token

        settings = get_settings()
        claims = decode_token(header[7:], secret=settings.jwt_secret_key,
                              algorithms=[settings.jwt_algorithm])
        return principal_from_claims(claims)
    except Exception:  # noqa: BLE001 — an unreadable token is simply "unknown"
        return None


def _pair(access: str, refresh: str, settings: AuthSettings) -> TokenPair:
    return TokenPair(
        access_token=access, refresh_token=refresh,
        expires_in=settings.access_token_expire_minutes * 60,
    )


def _require_self_signup(settings: AuthSettings = Depends(get_settings)) -> None:
    """Self-registration is off unless ALLOW_SELF_SIGNUP=1.

    No client calls it, and it verifies no email: anyone could register a
    future principal's address first, and school provisioning then reuses that
    existing login — handing the school to whoever registered it. Accounts are
    created by provisioning instead. Checked before the rate limiter, so a
    switched-off route is simply not there.
    """
    if not settings.allow_self_signup:
        raise NotFoundError("Not Found")


@router.post("/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(_require_self_signup), Depends(_register_limit)])
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    user = await svc.register(email=body.email, password=body.password, full_name=body.full_name)
    access, refresh = await svc.issue_pair(user)
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


@router.post("/login", response_model=TokenPair, dependencies=[Depends(_login_limit)])
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    # Both outcomes are recorded. Without this the platform audit trail covered
    # administrative actions only, so an investigation could see a tenant being
    # archived but never who signed in to do it, and a password-guessing run
    # against the highest-privilege account left no trace at all.
    await _login_failures.check(request, account=body.email)
    try:
        user = await svc.authenticate(email=body.email, password=body.password)
    except Exception:
        await _login_failures.fail(request, account=body.email)
        # In its own transaction: the 401 about to be raised would roll back
        # anything written through the request session, erasing the very record
        # of the rejection. Verified — without this, a wrong password left no
        # trace at all.
        await record_auth_event_isolated(
            get_session_factory(), action="auth.login_failed",
            email=body.email, request=request,
        )
        raise
    await _login_failures.clear(request, account=body.email)
    access, refresh = await svc.issue_pair(user)
    await record_auth_event(
        session, action="auth.login", email=user.email, user_id=str(user.id),
        request=request, detail={"superadmin": bool(user.is_superadmin)},
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


# Resolve a school-scoped ID to the auth user behind it.
#
# Students and staff live in the tenant tables with row-level security on, and
# a person signing in has no session yet — so there is no school context to
# filter by and RLS would hide every row. The lookup therefore runs with
# bypass_rls, but it is still tightly bounded: the school is pinned by its
# globally unique slug first, and only that school's rows are considered.
_RESOLVE_SQL = text("""
    SELECT p.user_id
      FROM schools s
      JOIN (
            SELECT school_id, admission_no AS code, user_id FROM students
            UNION ALL
            SELECT school_id, employee_no  AS code, user_id FROM staff
           ) AS p ON p.school_id = s.id
     WHERE lower(s.slug) = lower(:school_code)
       AND lower(p.code) = lower(:code)
     LIMIT 2
""")


@router.post("/login-by-id", response_model=TokenPair, dependencies=[Depends(_login_limit)])
async def login_by_id(
    body: LoginByIdRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    """Sign in with a school code and an admission / employee number.

    Every failure returns the same message on purpose. Saying "no such school"
    or "that ID has no login" would let anyone enumerate a school's roll numbers
    from the login screen.
    """
    generic = UnauthorizedError("Those details did not match an account")
    account = f"id:{body.school_code.strip()}/{body.user_id.strip()}"
    await _login_failures.check(request, account=account)
    try:
        user = await _resolve_by_id(body, session, svc, generic)
    except UnauthorizedError:
        await _login_failures.fail(request, account=account)
        raise
    await _login_failures.clear(request, account=account)

    access, refresh = await svc.issue_pair(user)
    await record_auth_event(
        session, action="auth.login", email=user.email, user_id=str(user.id),
        request=request, detail={"method": "school_id"},
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return _pair(access, refresh, settings)


async def _resolve_by_id(body: LoginByIdRequest, session, svc: AuthService,
                         generic: UnauthorizedError):
    """The school ID's account, with its password checked — or `generic`."""
    await enter_platform_scope(session)
    rows = (
        await session.execute(
            _RESOLVE_SQL,
            {"school_code": body.school_code.strip(), "code": body.user_id.strip()},
        )
    ).all()

    # Two hits means the same code exists as both a student and a staff number
    # in one school. Refuse rather than guess which person is signing in.
    if len(rows) != 1 or rows[0][0] is None:
        hash_password("dummy")  # burn a hash cycle, same as the email path
        raise generic

    user = await UserRepository(session).get_by_id(rows[0][0])
    if user is None or user.hashed_password is None or not user.is_active:
        hash_password("dummy")
        raise generic

    # Reuse the email path's verification so both routes age together.
    try:
        return await svc.authenticate(email=user.email, password=body.password)
    except UnauthorizedError:
        raise generic from None


@router.post("/refresh", response_model=TokenPair)
async def refresh(
    body: RefreshRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    token = body.refresh_token or request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise UnauthorizedError("Missing refresh token")
    access, new_refresh = await svc.tokens.rotate(token)
    set_auth_cookies(response, access=access, refresh=new_refresh, settings=settings,
                     request=request)
    return _pair(access, new_refresh, settings)


@router.post("/logout", response_model=MessageOut)
async def logout(
    body: RefreshRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    principal: Principal | None = Depends(optional_principal),
) -> MessageOut:
    token = body.refresh_token or request.cookies.get(REFRESH_COOKIE)
    if token:
        await svc.tokens.revoke_refresh(token)
    if principal is not None:
        await record_auth_event(
            session, action="auth.logout", email=principal.email,
            user_id=principal.user_id, request=request,
        )
    clear_auth_cookies(response)
    return MessageOut(message="Logged out")


@router.get("/me", response_model=UserOut)
async def me(
    principal: Principal = Depends(current_principal),
    session=Depends(get_session),
) -> UserOut:
    user = await UserRepository(session).get_by_id(principal.user_id)
    if user is None:
        raise NotFoundError("User not found")
    return UserOut(id=str(user.id), email=user.email, full_name=user.full_name,
                   is_active=user.is_active, is_verified=user.is_verified,
                   is_superadmin=user.is_superadmin, auth_provider=user.auth_provider)


@router.post("/change-password", response_model=MessageOut)
async def change_password(
    body: ChangePasswordRequest,
    principal: Principal = Depends(current_principal),
    session=Depends(get_session),
    svc: AuthService = Depends(get_auth_service),
) -> MessageOut:
    user = await UserRepository(session).get_by_id(principal.user_id)
    if user is None:
        raise NotFoundError("User not found")
    await svc.change_password(user=user, current=body.current_password, new=body.new_password)
    return MessageOut(message="Password changed. Please sign in again.")


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)


_FORGOT_REPLY = "If an account exists for that email, a link to reset the password is on its way."
_RESET_INVALID = "This reset link is invalid or has expired. Ask for a new one."


@router.post("/forgot-password", response_model=MessageOut, dependencies=[Depends(_forgot_limit)])
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    svc: AuthService = Depends(get_auth_service),
    redis=Depends(get_redis),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> MessageOut:
    """Email a single-use link to choose a new password. Changes nothing yet.

    Same reply whether or not the address has an account, and whether or not a
    mail went out, so the form cannot be used to find out who is registered.
    Limited per IP (the dependency) and per address (``allow_request``).

    Platform super admins are left out on purpose: the account that runs every
    school is recovered by an operator on the server, not by whoever can read
    its mailbox.
    """
    generic = MessageOut(message=_FORGOT_REPLY)
    email = str(body.email).strip().lower()
    resets = PasswordResetService(redis)
    if not await resets.allow_request(email):
        return generic
    user = await svc.users.get_by_email(email)
    if user is None or not user.is_active or user.is_superadmin:
        return generic
    token = await resets.issue(user_id=user.id, hashed_password=user.hashed_password)
    # In the fragment, so the token never reaches a server log on the way in.
    link = f"{settings.reset_page_url()}#{urlencode({'token': token, 'email': user.email})}"
    sent = await send_password_reset_link_email(
        settings, to=user.email, link=link, minutes=RESET_TTL_SECONDS // 60,
    )
    await record_auth_event(
        session, action="auth.password_reset_requested", email=user.email,
        user_id=str(user.id), request=request, detail={"emailed": bool(sent)},
    )
    return generic


@router.post("/reset-password", response_model=MessageOut, dependencies=[Depends(_reset_limit)])
async def reset_password(
    body: ResetPasswordRequest,
    request: Request,
    svc: AuthService = Depends(get_auth_service),
    redis=Depends(get_redis),
    session=Depends(get_session),
) -> MessageOut:
    """Set a new password from a forgot-password link, and sign out everywhere."""
    claim = await PasswordResetService(redis).consume(body.token)
    if claim is None:
        raise UnauthorizedError(_RESET_INVALID)
    user = await svc.users.get_by_id(claim.user_id)
    # The password changed since the link was sent (by any route): it is stale.
    if (
        user is None or not user.is_active or user.is_superadmin
        or password_fingerprint(user.id, user.hashed_password) != claim.fingerprint
    ):
        raise UnauthorizedError(_RESET_INVALID)
    await svc.reset_password(user=user, new=body.new_password)
    await record_auth_event(
        session, action="auth.password_reset", email=user.email,
        user_id=str(user.id), request=request,
    )
    return MessageOut(message="Your password has been changed. Sign in with the new one.")
