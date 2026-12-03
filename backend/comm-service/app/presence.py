"""Who was on Skolar a moment ago: "Online" / "Last seen" on Messages (Teacher BUG-022).

There is no presence table, and one row per request would be a write on every
poll for no lasting value, so this lives in Redis: one key per user holding the
last time they called a comm endpoint, kept for 30 days. Every portal page polls
the bell's unread count and an open thread polls its messages, so "called comm
in the last two minutes" is a fair reading of "has Skolar open".

Best effort in both directions. Redis down, or a restart that loses it, means
nobody shows a "last seen", never that a request fails: presence is a courtesy,
not something anything depends on.

The client is handed in by app.main (``configure``) rather than read off
``request.app.state``: the single-port server re-exposes these routes on its own
app, whose state is not comm-service's.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import UTC, datetime, timedelta

from fastapi import Depends
from skolar_common.rbac import Principal

#: How long a "last seen" is remembered.
KEEP = timedelta(days=30)
#: Seen this recently reads as "Online". The portals use the same figure.
ONLINE_WINDOW = timedelta(minutes=2)

_redis = None


def configure(redis) -> None:
    global _redis
    _redis = redis


def _key(user_id) -> str:
    return f"comm:presence:{user_id}"


async def touch(user_id, now: datetime | None = None) -> None:
    """Record that this user is here now."""
    if _redis is None or not user_id:
        return
    stamp = (now or datetime.now(UTC)).isoformat()
    try:
        await _redis.set(_key(user_id), stamp, ex=int(KEEP.total_seconds()))
    except Exception:  # noqa: BLE001 - presence must never fail a request
        return


async def last_seen(user_ids: Iterable[str]) -> dict[str, datetime]:
    """When each of these users was last here, for those we know."""
    ids = [str(u) for u in user_ids if u]
    if _redis is None or not ids:
        return {}
    try:
        values = await _redis.mget([_key(u) for u in ids])
    except Exception:  # noqa: BLE001 - no presence is shown rather than an error
        return {}
    out: dict[str, datetime] = {}
    for uid, raw in zip(ids, values or [], strict=False):
        if not raw:
            continue
        try:
            when = datetime.fromisoformat(raw if isinstance(raw, str) else raw.decode())
        except (ValueError, AttributeError):
            continue
        out[uid] = when if when.tzinfo else when.replace(tzinfo=UTC)
    return out


def touching(guard: Callable) -> Callable:
    """A route dependency: the route's own auth guard, then a presence stamp.

    FastAPI caches a dependency per request, so a router that lists this AND a
    route that asks for ``guard`` again still runs the guard once.
    """

    async def _seen(principal: Principal = Depends(guard)) -> None:
        await touch(principal.user_id)

    return _seen
