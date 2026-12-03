"""Recording sign-in activity in the platform audit trail.

Why this lives here rather than being called over HTTP: ``activity_logs`` is the
PLATFORM's audit trail, not a tenancy-owned table, and every service in this
deployment shares one database. Posting each login to another service would put
a network hop — and a failure mode — on the hot path of authentication, for a
row we can write in the same transaction.

Two rules shape what is written:

  * A failed sign-in records the email that was TRIED, never whether it exists.
    The login endpoint deliberately returns one message for a wrong password and
    an unknown address, and the audit trail must not become the enumeration
    oracle the API refuses to be — so both are recorded identically.

  * Passwords, tokens and hashes never appear. The row answers "who tried to
    sign in, from where, and did it work", which is what an investigation needs.

Best-effort by design: an audit write must never turn a valid sign-in into a
500. Failures are logged and swallowed.
"""

from __future__ import annotations

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_log = structlog.get_logger("auth.audit")

_INSERT = text(
    """
    INSERT INTO activity_logs (actor_user_id, actor_email, action, target_type,
                               target_id, detail, created_at, updated_at)
    VALUES (:actor_user_id, :actor_email, :action, :target_type,
            :target_id, CAST(:detail AS jsonb), now(), now())
    """
)


def client_ip(request) -> str | None:
    """The caller's address, preferring what the edge forwarded.

    The gateway sets X-Forwarded-For; taking the FIRST entry is the client, the
    rest are proxies. Trimmed to something that fits the column and cannot carry
    a newline into a log line.
    """
    if request is None:
        return None
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        first = fwd.split(",")[0].strip()
        if first:
            return first[:64]
    return request.client.host[:64] if request.client else None


async def record_auth_event_isolated(session_factory, **kwargs) -> None:
    """Record an event in its OWN transaction, committed immediately.

    For events that accompany a FAILURE. The request session is opened inside
    ``session.begin()``, so a row written through it dies with the exception that
    caused it — a rejected sign-in would audit itself and then roll the evidence
    back. Verified: before this existed, a wrong password left no trace at all.

    The factory is PASSED IN rather than imported here. Under the single-port
    backend every service's package is literally named ``app``, and only one such
    module tree stays resident — so a function-local ``from app.api.deps import
    …`` at request time resolves to whichever service happens to be resident
    (ai-service), not this one. Taking it as an argument keeps the resolution at
    module-import time, where it is correct.

    Best-effort like its sibling: an audit failure must never change what the
    caller sees.
    """
    try:
        async with session_factory() as session:
            await record_auth_event(session, **kwargs)
            await session.commit()
    except Exception as exc:  # noqa: BLE001 — never fail a request over this
        _log.warning("auth_audit_isolated_write_failed", error=repr(exc))


async def record_auth_event(
    session: AsyncSession,
    *,
    action: str,
    email: str | None,
    user_id: str | None = None,
    request=None,
    detail: dict | None = None,
) -> None:
    import json

    payload = dict(detail or {})
    ip = client_ip(request)
    if ip:
        payload["ip"] = ip
    if request is not None:
        agent = request.headers.get("user-agent")
        if agent:
            payload["user_agent"] = agent[:200]
    try:
        await session.execute(
            _INSERT,
            {
                "actor_user_id": user_id,
                "actor_email": (email or "").lower()[:320] or None,
                "action": action,
                "target_type": "auth",
                "target_id": user_id,
                "detail": json.dumps(payload),
            },
        )
    except Exception as exc:  # noqa: BLE001 — never fail a sign-in over an audit row
        _log.warning("auth_audit_write_failed", action=action, error=repr(exc))
