"""Redis fixed-window rate limiting, as a FastAPI dependency.

Usage:
    login_limit = RateLimiter(times=5, seconds=60, scope="login")

    @router.post("/login", dependencies=[Depends(login_limit)])
    ...

Reads the Redis client from ``request.app.state.redis`` (set by the app factory).
Keyed by client identity (authenticated user id if present, else client IP).
On breach raises 429 with a ``Retry-After`` header.
"""

from __future__ import annotations

import ipaddress
import os
from functools import lru_cache

import structlog
from starlette.requests import Request

from .exceptions import TooManyRequestsError

_log = structlog.get_logger("ratelimit")


@lru_cache(maxsize=1)
def _extra_trusted(raw: str) -> tuple:
    """TRUSTED_PROXIES: comma-separated addresses or CIDR blocks of our own
    proxies that are public (a load balancer, a CDN); bad entries are skipped."""
    nets = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            nets.append(ipaddress.ip_network(part, strict=False))
        except ValueError:
            _log.warning("ratelimit.bad_trusted_proxy", entry=part)
    return tuple(nets)


def _parse(hop: str):
    """An address out of one X-Forwarded-For entry, or None. Accepts a bare
    IPv4/IPv6, ``1.2.3.4:5678``, ``[2001:db8::1]:443`` and an IPv4-mapped v6."""
    h = hop.strip().strip('"')
    if h.startswith("[") and "]" in h:
        h = h[1:h.index("]")]
    elif h.count(":") == 1:
        h = h.split(":", 1)[0]
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip


# Our own hops. Spelled out rather than ``ip.is_private``, which also counts
# the documentation and reserved ranges as private.
_OWN_NETWORKS = tuple(ipaddress.ip_network(n) for n in (
    "127.0.0.0/8", "::1/128",                            # loopback
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",    # RFC 1918, docker bridges
    "fc00::/7",                                          # IPv6 unique local
    "169.254.0.0/16", "fe80::/10",                       # link-local
))


def _trusted(ip) -> bool:
    """One of our own hops: loopback, RFC 1918 / unique-local (which covers the
    docker bridges), link-local, or listed in TRUSTED_PROXIES."""
    nets = _OWN_NETWORKS + _extra_trusted(os.environ.get("TRUSTED_PROXIES", ""))
    return any(ip.version == net.version and ip in net for net in nets)


def client_identity(request: Request) -> str:
    """Who to charge this request to: the first address, walking
    X-Forwarded-For from the right, that is not one of our own proxies.

    A browser reaches the backend through nginx-proxy-manager and then the
    website's Next server (/api rewrite), and each proxy may append the peer it
    saw. The rightmost entries are therefore ours, and the same for every
    visitor; taking the last one blindly let one person spend the allowance of
    every parent on every school's enquiry form, and of every sign-in
    (``rl:login:127.0.0.1`` was once found at 176). The leftmost entry is
    whatever the caller typed, so it is not taken either: the walk stops at the
    first untrusted hop, and a forged entry further left is only reached when
    every hop to its right is one of ours. With no usable header, the peer.
    """
    peer = request.client.host if request.client else ""
    fwd = request.headers.get("x-forwarded-for")
    peer_ip = _parse(peer) if peer else None
    # A header from an untrusted peer was written by the caller: ignore it.
    if fwd and (peer_ip is None or _trusted(peer_ip)):
        hops = [h for h in fwd.split(",") if h.strip()]
        leftmost = None
        for hop in reversed(hops):
            ip = _parse(hop)
            if ip is None:
                break  # garbage: nothing left of it can be trusted
            leftmost = ip
            if not _trusted(ip):
                return str(ip)
        if leftmost is not None:
            return str(leftmost)  # every hop ours: the client is on our network
    return str(peer_ip) if peer_ip is not None else (peer or "unknown")


async def _bump(redis, key: str, seconds: int) -> tuple[int, int]:
    """Count one hit against ``key`` and return ``(count, seconds left)``.

    INCR and EXPIRE are two commands, and the window used to be opened by
    sending the EXPIRE only when the INCR came back 1. Anything that broke the
    pair — a Redis hiccup, or the backend restarting, which it does often —
    left the key with no expiry at all, and because the count never returns to
    1 nothing ever set one again. That is not a window that drains slowly, it
    is a counter that never resets: ``rl:login:127.0.0.1`` was found sitting at
    176 with TTL -1, permanently past its limit of 60, and every sign-in on the
    platform answered "Rate limit exceeded" for good until the key was deleted
    by hand.

    So the expiry is (re)applied by ANY hit that finds it missing. The pair is
    still not atomic, but it no longer has to be: the worst a broken pair can
    now cost is one key briefly without a TTL, which the very next request
    repairs — including keys the old code already stranded.
    """
    count = await redis.incr(key)
    ttl = await redis.ttl(key)
    if ttl < 0:
        await redis.expire(key, seconds)
        ttl = seconds
    return count, ttl


class RateLimiter:
    def __init__(self, *, times: int, seconds: int, scope: str, message: str = "Rate limit exceeded. Try again later.") -> None:
        self.times = times
        self.seconds = seconds
        self.scope = scope
        # What the person is told, in the words of the screen they are on.
        self.message = message

    async def __call__(self, request: Request) -> None:
        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return  # not wired — fail open

        key = f"rl:{self.scope}:{client_identity(request)}"
        # Fail OPEN on Redis errors: a limiter outage must never take down auth.
        # The 429 raise happens OUTSIDE this try so it isn't swallowed.
        try:
            count, ttl = await _bump(redis, key, self.seconds)
        except Exception:  # noqa: BLE001
            _log.warning("ratelimit_backend_unavailable", scope=self.scope)
            return

        if count > self.times:
            raise TooManyRequestsError(
                self.message,
                details={"retry_after": max(ttl, 1), "limit": self.times,
                         "window_seconds": self.seconds},
            )


class FailureLimiter:
    """Count FAILED attempts, not attempts.

    A plain RateLimiter on a sign-in route spends the budget on successes too.
    At five a minute per IP that locked out a whole school behind one NAT the
    moment a staffroom signed in together, and a demo visitor who opened four
    portals in a row — every one a correct password — got "Rate limit exceeded"
    on the fifth. Brute force is guessing, and guessing is failing, so only a
    failure is counted.

    Two keys, because they stop different attacks:
      * per IP: one address trying many accounts (spraying);
      * per account: many addresses trying one account.
    The account key is the reason a shared school IP is safe to allow more —
    one person mistyping their password cannot lock the building out.

    Usage, inside the route:
        await limiter.check(request, account=email)      # before verifying
        ... on bad credentials: await limiter.fail(request, account=email)
        ... on success:         await limiter.clear(account=email, request=request)
    """

    def __init__(self, *, scope: str, ip_failures: int, ip_seconds: int,
                 account_failures: int, account_seconds: int) -> None:
        self.scope = scope
        self.ip_failures, self.ip_seconds = ip_failures, ip_seconds
        self.account_failures, self.account_seconds = account_failures, account_seconds

    def _keys(self, request: Request, account: str) -> tuple[str, str]:
        return (f"rlf:{self.scope}:ip:{client_identity(request)}",
                f"rlf:{self.scope}:acct:{account.strip().lower()}")

    async def check(self, request: Request, *, account: str) -> None:
        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return
        ip_key, acct_key = self._keys(request, account)
        try:
            ip_n = int(await redis.get(ip_key) or 0)
            acct_n = int(await redis.get(acct_key) or 0)
            blocked_key = (ip_key if ip_n >= self.ip_failures
                           else acct_key if acct_n >= self.account_failures else None)
            ttl = await redis.ttl(blocked_key) if blocked_key else 0
            if blocked_key and ttl < 0:
                # A strike key stranded without an expiry (see _bump) is worse
                # here than anywhere: check() raises before the route reaches
                # fail(), so nothing would ever touch the key again and the
                # account — or the whole IP — would be locked out for ever.
                # Give it the window it should have had and let it drain.
                ttl = self.ip_seconds if blocked_key == ip_key else self.account_seconds
                await redis.expire(blocked_key, ttl)
        except Exception:  # noqa: BLE001 — fail open, as RateLimiter does
            _log.warning("ratelimit_backend_unavailable", scope=self.scope)
            return
        if blocked_key:
            raise TooManyRequestsError(
                "Too many wrong attempts. Try again in a few minutes.",
                details={"retry_after": max(ttl, 1)},
            )

    async def fail(self, request: Request, *, account: str) -> None:
        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return
        ip_key, acct_key = self._keys(request, account)
        try:
            for key, window in ((ip_key, self.ip_seconds), (acct_key, self.account_seconds)):
                await _bump(redis, key, window)
        except Exception:  # noqa: BLE001
            _log.warning("ratelimit_backend_unavailable", scope=self.scope)

    async def clear(self, request: Request, *, account: str) -> None:
        """A correct password wipes that ACCOUNT's strikes (not the IP's — a
        sprayer who knows one password must not reset their own counter)."""
        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return
        try:
            await redis.delete(self._keys(request, account)[1])
        except Exception:  # noqa: BLE001
            pass
