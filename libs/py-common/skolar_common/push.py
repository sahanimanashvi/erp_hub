"""Push notifications (FCM HTTP v1).

Third outbound channel alongside email and SMS in ``channels.py``, and wired the
same way: unless it is configured it does nothing and costs nothing, so the
default in-app-only path is untouched.

Enable with:

    FCM_PROJECT_ID=<firebase project id>
    GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
    NOTIFY_CHANNELS=push            # add to the existing comma list

Device tokens live in ``device_tokens`` (see the alembic revision that creates
it). A token is per install, not per user: reinstalling or clearing data mints a
new one, and signing in as somebody else on the same handset must move the token
to the new user — which is why register() upserts on the token, not the user.

Tokens die. FCM answers UNREGISTERED / INVALID_ARGUMENT for a token that has
been uninstalled, and we delete those on the spot; otherwise a school's table
fills with dead handsets and every send wastes a request on them.
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.error
import urllib.request

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.push")

_FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_token_cache: dict[str, tuple[str, float]] = {}


def project_id() -> str:
    return (os.getenv("FCM_PROJECT_ID") or "").strip()


def enabled() -> bool:
    """True only when a project and credentials are both present."""
    creds = (os.getenv("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
    return bool(project_id()) and bool(creds) and os.path.exists(creds)


def _access_token() -> str | None:
    """Mint (and briefly cache) an OAuth token from the service-account key.

    google-auth is imported lazily so the library stays an optional dependency —
    a deployment that never turns push on does not need it installed.
    """
    cached = _token_cache.get("t")
    if cached and cached[1] > time.time() + 60:
        return cached[0]
    try:
        from google.auth.transport.requests import Request  # type: ignore
        from google.oauth2 import service_account  # type: ignore
    except ImportError:
        log.warning("push enabled but google-auth is not installed — skipping")
        return None
    try:
        creds = service_account.Credentials.from_service_account_file(
            os.environ["GOOGLE_APPLICATION_CREDENTIALS"], scopes=[_FCM_SCOPE]
        )
        creds.refresh(Request())
        _token_cache["t"] = (creds.token, time.time() + 3000)
        return creds.token
    except Exception:  # noqa: BLE001 — never break the caller
        log.exception("could not mint an FCM access token")
        return None


# ─────────────────────────────── token registry ────────────────────────────────

_UPSERT = text("""
    INSERT INTO device_tokens (token, user_id, school_id, platform, updated_at)
    VALUES (:token, :uid, :sid, :platform, now())
    ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           school_id = EXCLUDED.school_id,
           platform = EXCLUDED.platform,
           updated_at = now()
""")

# Only the caller's own: a token is the handset's address, and one user must not
# be able to unhook another's phone from their notifications.
_DELETE = text("DELETE FROM device_tokens WHERE token = :token AND user_id = CAST(:uid AS uuid)")
_FOR_USERS = text(
    "SELECT token FROM device_tokens WHERE user_id = ANY(:uids)"
)


async def register(db: AsyncSession, *, token: str, user_id, school_id, platform: str) -> None:
    """Attach a device token to whoever is signed in on that handset."""
    await db.execute(_UPSERT, {
        "token": token, "uid": str(user_id),
        "sid": str(school_id) if school_id else None,
        "platform": platform[:16],
    })


async def unregister(db: AsyncSession, *, token: str, user_id) -> None:
    """Called on sign-out, so the next person on this handset is not sent
    somebody else's notifications. Removes the token only while it is the
    signing-out user's: if someone else has since signed in on the handset, it
    is theirs now and stays."""
    await db.execute(_DELETE, {"token": token, "uid": str(user_id)})


async def tokens_for(db: AsyncSession, user_ids: list[str]) -> list[str]:
    if not user_ids:
        return []
    rows = (await db.execute(_FOR_USERS, {"uids": [str(u) for u in user_ids]})).all()
    return [r[0] for r in rows]


# ──────────────────────────────────  send  ─────────────────────────────────────

def _post(access_token: str, message: dict) -> tuple[bool, str]:
    url = f"https://fcm.googleapis.com/v1/projects/{project_id()}/messages:send"
    req = urllib.request.Request(
        url,
        data=json.dumps({"message": message}).encode(),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            return res.status < 300, ""
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        return False, body
    except Exception as e:  # noqa: BLE001
        return False, str(e)


async def send(
    db: AsyncSession,
    *,
    user_ids: list[str],
    title: str,
    body: str,
    kind: str = "",
    reference_id: str | None = None,
) -> int:
    """Push to every device belonging to these users. Returns devices reached.

    Never raises — push is best-effort and must not break whatever triggered it.
    """
    if not enabled() or not user_ids:
        return 0
    try:
        tokens = await tokens_for(db, user_ids)
        if not tokens:
            return 0
        access = _access_token()
        if not access:
            return 0

        sent = 0
        dead: list[str] = []
        for tok in tokens:
            ok, err = _post(access, {
                "token": tok,
                "notification": {"title": title[:200], "body": (body or "")[:400]},
                # The data block is what the app routes on when the user taps.
                "data": {"kind": kind, "reference_id": reference_id or ""},
                "android": {"priority": "high"},
            })
            if ok:
                sent += 1
            elif "UNREGISTERED" in err or "INVALID_ARGUMENT" in err:
                dead.append(tok)

        if dead:
            # Reap uninstalled handsets so the table does not grow forever.
            await db.execute(
                text("DELETE FROM device_tokens WHERE token = ANY(:t)"), {"t": dead}
            )
            log.info("pruned %d dead device tokens", len(dead))
        return sent
    except Exception:  # noqa: BLE001
        log.exception("push send failed (kind=%s)", kind)
        return 0
