"""Notification fan-out.

A single place every service uses to drop a personal feed item into the
``notifications`` table (owned by comm-service, but one shared Postgres, so any
service can insert with raw SQL). Enumeration helpers resolve *who* to notify —
by school/role via ``memberships``, or by section via ``students``/``guardians``.

Fan-out must never break the thing that triggered it: an announcement still
posts even if notifying its audience fails. Every insert therefore runs inside a
SAVEPOINT (``begin_nested``) and swallows errors, so a fan-out failure rolls back
only itself and leaves the caller's transaction intact.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterable

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.notify")

_INSERT = text(
    "INSERT INTO notifications (school_id, user_id, kind, title, body, reference_id) "
    "VALUES (:sid, :uid, :kind, :title, :body, :ref)"
)

# Which of these people belong to the school. A notice is the school's, so it
# reaches the school's own people only (see _members_only).
_MEMBERS = text(
    "SELECT DISTINCT user_id::text AS uid FROM memberships "
    "WHERE school_id = CAST(:sid AS uuid) AND user_id = ANY(CAST(:ids AS uuid[]))"
)


async def _members_only(db: AsyncSession, school_id, user_ids: list[str]) -> set[str]:
    """The ones among ``user_ids`` with a membership at ``school_id``.

    notify_users trusted its list. Recipients are worked out by each sender
    (a staff record's login, a guardian's, a class's students), and a login id
    that did not belong to the school (linked by mistake, or by a request that
    named another school's user) was sent the school's notice on every
    channel: a bell item they could not see, but also e-mail, SMS and a push to
    their phone. Fails closed: if this cannot be read, nobody is notified.
    """
    if not user_ids:
        return set()
    try:
        async with db.begin_nested():
            rows = (await db.execute(_MEMBERS, {"sid": str(school_id), "ids": user_ids})).all()
    except Exception:  # noqa: BLE001 — a notice must never break its trigger
        log.exception("notification recipient check failed; nobody notified")
        return set()
    return {str(r.uid) for r in rows}


# A recipient's own switches. Parent > Settings > Notification Preferences saves
# "notify.<category>.<channel>" (channel app, email or sms) in the per-user
# "parent-portal" document (user_preferences); false turns that channel off for
# that category. They were saved and never read, so a parent who turned School
# announcements off still got every one on the bell (PP-056). Only the kinds a
# switch names can be muted: a kind not listed here is nothing a parent was
# offered to turn off, and always goes out.
_SWITCH_FOR_KIND = {
    "announcement": "announcement", "notice": "announcement",
    "assignment": "assignment", "quiz": "assignment",
    "attendance": "attendance",
    "exam": "exam", "result": "exam",
    "fee": "fee",
    "meeting": "ptm", "ptm": "ptm",
}
_SWITCH_DOCS = ["parent-portal"]
_SWITCHES = text(
    "SELECT user_id::text AS uid, value ->> :app AS app, value ->> :email AS email, value ->> :sms AS sms "
    "FROM user_preferences WHERE key = ANY(:docs) AND user_id = ANY(:ids)"
)


async def muted_for(db: AsyncSession, user_ids: list[str], kind: str) -> dict[str, set[str]]:
    """Who has turned each channel off for this kind: {"app"|"email"|"sms": user ids}.

    Fails open, in its own SAVEPOINT: a recipient whose switches cannot be read
    is sent the notice, as before the switches were honoured.
    """
    muted: dict[str, set[str]] = {"app": set(), "email": set(), "sms": set()}
    category = _SWITCH_FOR_KIND.get(kind)
    if category is None or not user_ids:
        return muted
    keys = {ch: f"notify.{category}.{ch}" for ch in muted}
    try:
        async with db.begin_nested():
            rows = (await db.execute(_SWITCHES, {**keys, "docs": _SWITCH_DOCS, "ids": user_ids})).all()
    except Exception:  # noqa: BLE001 — a switch lookup must never stop a notice
        log.exception("notification switch lookup failed (kind=%s)", kind)
        return muted
    for row in rows:
        for ch in muted:
            if getattr(row, ch) == "false":
                muted[ch].add(row.uid)
    return muted


def _uid(value) -> str | None:
    """A user id in canonical form, or None for anything that is not one (an
    id that is not a UUID would fail the whole batch's insert)."""
    if value is None:
        return None
    try:
        return str(uuid.UUID(str(value)))
    except ValueError:
        return None


async def notify_users(
    db: AsyncSession,
    *,
    school_id,
    user_ids: Iterable,
    kind: str,
    title: str,
    body: str | None = None,
    reference_id=None,
    exclude=None,
    email_sms: bool = True,
    sms_event: str | None = None,
    sms_values: dict | None = None,
) -> int:
    """Insert one notification per distinct user_id. Returns the count written.

    Never raises: runs in a SAVEPOINT and logs-and-swallows on failure so the
    caller's own commit is unaffected.

    ``email_sms=False`` keeps a notice to the app and push even where the
    install has e-mail/SMS on — for senders that choose their own channels
    (online classes go to WhatsApp instead).

    ``sms_event`` names the Setup > System SMS Template this notice's SMS is
    built from (``system_sms.EVENTS``), filled with ``sms_values``. Looked up
    only when an SMS gateway is configured; with no enabled template for it the
    SMS is the title and body, as before.
    """
    exclude_s = _uid(exclude)
    seen: set[str] = set()
    rows: list[dict] = []
    for uid in user_ids:
        s = _uid(uid)
        if s is None or s == exclude_s or s in seen:
            continue
        seen.add(s)
        rows.append({
            "sid": str(school_id),
            "uid": s,
            "kind": kind[:24],
            "title": title[:200],
            "body": body,
            "ref": str(reference_id) if reference_id else None,
        })
    if not rows:
        return 0
    members = await _members_only(db, school_id, sorted(seen))
    if len(members) < len(seen):
        log.warning("notice %s: %d recipient(s) are not members of school %s; skipped",
                    kind, len(seen - members), school_id)
        seen &= members
        rows = [r for r in rows if r["uid"] in seen]
        if not rows:
            return 0
    # The bell and push follow the "app" switch; email and SMS their own.
    muted = await muted_for(db, list(seen), kind)
    rows = [r for r in rows if r["uid"] not in muted["app"]]
    in_app = [u for u in seen if u not in muted["app"]]
    if rows:
        try:
            async with db.begin_nested():
                await db.execute(_INSERT, rows)
        except Exception:  # noqa: BLE001 — fan-out must never break the trigger
            log.exception("notification fan-out failed (kind=%s, n=%d)", kind, len(rows))
            return 0

    # Optional outbound layer (email / SMS). No-op with zero extra queries unless
    # NOTIFY_CHANNELS is configured, so the default in-app-only path is untouched.
    try:
        from skolar_common import channels

        if email_sms and channels.any_enabled():
            sms_text = sms_dlt = None
            if sms_event and channels.sms_enabled():
                from skolar_common import system_sms

                fallback = f"{title}\n{body or title}".strip()
                sms_text, sms_dlt = await system_sms.sms_for_event(
                    db, school_id, sms_event, values=sms_values, fallback=fallback,
                )
            await channels.dispatch(
                db, user_ids=list(seen), subject=title, body=body or title,
                skip_email=muted["email"], skip_sms=muted["sms"],
                sms_text=sms_text, sms_template_id=sms_dlt,
            )
    except Exception:  # noqa: BLE001 — outbound is best-effort, never breaks the trigger
        log.exception("outbound channel dispatch failed (kind=%s)", kind)

    # Mobile push. Same contract as the channels above: costs nothing and issues
    # no queries unless FCM is configured, and never breaks the trigger.
    try:
        from skolar_common import channels, push

        if in_app and channels.push_enabled():
            await push.send(
                db, user_ids=in_app, title=title, body=body or title,
                kind=kind, reference_id=str(reference_id) if reference_id else None,
            )
    except Exception:  # noqa: BLE001 — push is best-effort
        log.exception("push dispatch failed (kind=%s)", kind)
    return len(rows)


async def members_of_school(db: AsyncSession, school_id, role: str | None = None) -> list[str]:
    """user_ids of everyone in a school, optionally filtered to one role."""
    sql = "SELECT DISTINCT user_id FROM memberships WHERE school_id = :sid"
    params: dict = {"sid": str(school_id)}
    if role:
        sql += " AND role = :role"
        params["role"] = role
    try:
        rows = (await db.execute(text(sql), params)).all()
        return [str(r.user_id) for r in rows if r.user_id]
    except Exception:  # noqa: BLE001
        log.exception("members_of_school lookup failed")
        return []


async def guardians_of_student(db: AsyncSession, student_id) -> list[str]:
    """Login user_ids of one student's guardians.

    ``recipients_of_section`` answers the same question for a whole section,
    which is the wrong shape for anything addressed to one child: a mark, a
    piece of feedback. Sending those section-wide would show every family the
    result of every other family's child.

    Unlinked guardians (no ``user_id``) are skipped — they cannot log in, so
    there is no feed to write to.
    """
    if student_id is None:
        return []
    try:
        rows = (await db.execute(text(
            "SELECT DISTINCT g.user_id FROM guardians g "
            "JOIN student_guardians sg ON sg.guardian_id = g.id "
            "WHERE sg.student_id = :sid AND g.user_id IS NOT NULL"
        ), {"sid": str(student_id)})).all()
        return [str(r.user_id) for r in rows if r.user_id]
    except Exception:  # noqa: BLE001
        log.exception("guardians_of_student lookup failed")
        return []


async def recipients_of_section(db: AsyncSession, section_id) -> list[str]:
    """Login user_ids for a section's students AND their guardians.

    Unlinked people (no ``user_id``) are silently skipped — they can't log in,
    so there's nothing to notify.
    """
    if section_id is None:
        return []
    ids: list[str] = []
    try:
        srows = (await db.execute(
            text("SELECT user_id FROM students WHERE section_id = :sec AND user_id IS NOT NULL"),
            {"sec": str(section_id)},
        )).all()
        ids += [str(r.user_id) for r in srows if r.user_id]
        grows = (await db.execute(text(
            "SELECT DISTINCT g.user_id FROM guardians g "
            "JOIN student_guardians sg ON sg.guardian_id = g.id "
            "JOIN students s ON s.id = sg.student_id "
            "WHERE s.section_id = :sec AND g.user_id IS NOT NULL"
        ), {"sec": str(section_id)})).all()
        ids += [str(r.user_id) for r in grows if r.user_id]
    except Exception:  # noqa: BLE001
        log.exception("recipients_of_section lookup failed")
    return ids
