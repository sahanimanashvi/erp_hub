#!/usr/bin/env python
"""Operator commands for a deployed server, run inside the backend image.

    admin_tool.py create-superadmin     the platform administrator, from
                                        SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD;
                                        an existing account is left as it is
    admin_tool.py reset-2fa <email>     clear an account's authenticator (a lost
                                        phone); its next sign-in sets up a new one
    admin_tool.py set-password <email>  a new password from NEW_PASSWORD (12+)

Connects as the database owner (OWNER_DATABASE_URL), since row-level security
holds the app's own role back. Through ./erp on the server, never by hand with
the URL typed out.
"""

from __future__ import annotations

import os
import sys
import time

import psycopg
from skolar_common.security import SESSIONS_ENDED_TTL, hash_password, sessions_ended_key


def _connect() -> psycopg.Connection:
    url = os.environ["OWNER_DATABASE_URL"].replace("postgresql+asyncpg://", "postgresql://")
    return psycopg.connect(url, autocommit=False)


def _end_sessions(user_id) -> None:
    """Refuse the account's access tokens already handed out, as well.

    Revoking the refresh tokens stops renewal, but each access token already
    out (15 minutes) stayed good: whoever had the phone kept their session that
    long. This sets the same mark a password change in the app sets
    (skolar_common.auth.end_sessions), which every service checks.
    """
    url = os.environ.get("REDIS_URL")
    if not url:
        print("REDIS_URL is not set: sessions already open end on their own within 15 minutes.")
        return
    try:
        import redis

        redis.Redis.from_url(url).set(
            sessions_ended_key(user_id), str(int(time.time())), ex=SESSIONS_ENDED_TTL,
        )
    except Exception as exc:  # noqa: BLE001 — the database change has been made
        print(f"Could not reach Redis ({exc.__class__.__name__}): sessions already open "
              "end on their own within 15 minutes.")


def create_superadmin() -> int:
    email = os.environ.get("SUPERADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("SUPERADMIN_PASSWORD", "")
    if not email or len(password) < 12:
        print("SUPERADMIN_EMAIL and a SUPERADMIN_PASSWORD of 12+ characters are needed.")
        return 2
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT is_superadmin FROM users WHERE lower(email) = %s", (email,))
        row = cur.fetchone()
        if row is not None:
            print(f"{email}: exists ({'platform admin' if row[0] else 'NOT a platform admin'}), left as it is.")
            return 0 if row[0] else 1
        cur.execute(
            "INSERT INTO users (email, hashed_password, full_name, is_active, is_verified,"
            " is_superadmin, auth_provider) VALUES (%s, %s, %s, true, true, true, 'local')",
            (email, hash_password(password), "Platform Super Admin"),
        )
        conn.commit()
    print(f"{email}: platform admin created.")
    return 0


def reset_2fa(email: str) -> int:
    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            "UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL"
            " WHERE lower(email) = %s RETURNING id",
            (email.strip().lower(),),
        )
        found = cur.fetchone()
        # Its open sessions end too: whoever has the phone keeps nothing.
        if found:
            cur.execute("UPDATE refresh_tokens SET revoked = true WHERE user_id = %s", (found[0],))
        conn.commit()
    if found:
        _end_sessions(found[0])
    print(f"{email}: authenticator cleared; the next sign-in sets up a new one."
          if found else f"{email}: no such account.")
    return 0 if found else 1


def set_password(email: str) -> int:
    password = os.environ.get("NEW_PASSWORD", "")
    if len(password) < 12:
        print("NEW_PASSWORD of 12+ characters is needed.")
        return 2
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("UPDATE users SET hashed_password = %s WHERE lower(email) = %s RETURNING id",
                    (hash_password(password), email.strip().lower()))
        found = cur.fetchone()
        if found:
            cur.execute("UPDATE refresh_tokens SET revoked = true WHERE user_id = %s", (found[0],))
        conn.commit()
    if found:
        _end_sessions(found[0])
    print(f"{email}: password changed, sessions signed out." if found else f"{email}: no such account.")
    return 0 if found else 1


def main(argv: list[str]) -> int:
    match argv:
        case ["create-superadmin"]:
            return create_superadmin()
        case ["reset-2fa", email]:
            return reset_2fa(email)
        case ["set-password", email]:
            return set_password(email)
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
