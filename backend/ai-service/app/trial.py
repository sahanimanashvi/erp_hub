"""The free-chat trial: four assistant questions per person, per portal.

Why this exists at all. Every assistant chat was measured at $0.011-$0.029 —
3,000-7,000 tokens, almost all of it the system prompt and tool schemas resent
on each turn — against a price of Rs. 49 per student per year (~$0.56). Roughly
thirty chats spend a student's entire annual fee, so an unmetered assistant is
not a feature with a cost, it is a feature that consumes the business. The
fifth question is therefore the upgrade prompt.

The hard part is not the counter, it is deciding WHO to count.

Every phone that installs the demo APK signs into the same seeded portal account
(``student@demo.skolarbot.com``), so the portal's ``user_id`` is one value shared
by every person who has ever downloaded it. Metering on it would give the entire
public four chats between them. So the app now asks people to sign in with their
own Google account BEFORE the portal login, and sends the token minted for that
sign-in alongside the portal's own token. This module reads the person out of
that second token.

That token is verified here with the platform's own JWT secret, not trusted as a
string, so the meter cannot be moved by editing a header. A header that is
missing, malformed or expired falls back to the portal user id — which is the
shared account, i.e. the strictest possible bucket. Failing that way round
matters: the fallback must never be the generous path, or skipping the gate
would be the way to get unlimited chats.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from skolar_common.rbac import Principal
from skolar_common.security import TokenError, decode_token
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

log = logging.getLogger("skolar.ai.trial")

IDENTITY_HEADER = "x-skolar-identity"

#: Plans that are not on the trial. Anything here chats without a cap.
_UNLIMITED_PLANS = frozenset({"plus", "school"})


@dataclass(frozen=True)
class Identity:
    """Who we are metering, and how sure we are about it."""

    key: str
    email: str | None = None
    #: True when it came from a verified identity token (a real person), False
    #: when we fell back to the shared portal account.
    verified: bool = False


@dataclass(frozen=True)
class TrialState:
    """The caller's standing in one portal's trial."""

    used: int
    limit: int
    plan: str = "free"

    @property
    def unlimited(self) -> bool:
        return self.plan in _UNLIMITED_PLANS or self.limit <= 0

    @property
    def remaining(self) -> int:
        if self.unlimited:
            return -1          # "no ceiling", distinct from 0 = "none left"
        return max(0, self.limit - self.used)

    @property
    def locked(self) -> bool:
        return not self.unlimited and self.used >= self.limit

    def as_dict(self) -> dict:
        return {
            "used": min(self.used, self.limit) if not self.unlimited else self.used,
            "limit": self.limit,
            "remaining": self.remaining,
            "locked": self.locked,
            "plan": self.plan,
            "unlimited": self.unlimited,
        }


def identity_of(request: Request, principal: Principal, *, secret: str, algorithm: str) -> Identity:
    """The person behind this request, from the verified identity token if present.

    Namespaced (``v:`` / ``u:``) so a demo visitor can never collide with a
    user id, and so a row's provenance is readable in the table.

    One person, one key. A user is ``u:<user id>`` whether the id comes from an
    ``access`` token in the header or from the portal sign-in itself. The header
    used to give ``g:<sub>`` instead, a second bucket for the same user: sending
    one's own token in the header, or leaving it off, gave every user two trials
    (migration 0009 folds the old ``g:`` rows into ``u:``).
    """
    raw = (request.headers.get(IDENTITY_HEADER) or "").strip()
    if raw:
        token = raw[7:].strip() if raw[:7].lower() == "bearer " else raw
        try:
            claims = decode_token(token, secret=secret, algorithms=[algorithm])
        except TokenError as exc:
            # Not an error worth failing the chat over — the caller simply lands
            # in the shared bucket, which is the stricter side of the trade.
            log.info("unusable identity token, metering on the portal account: %s", exc)
        else:
            sub = claims.get("sub")
            kind = claims.get("type")
            # Two shapes of identity, both verified with the platform's own
            # secret so neither can be forged:
            #
            #   "identity" — minted at the demo door for a named visitor. Grants
            #                nothing; it exists only to be counted.
            #   "access"   — a real sign-in (the app's Google gate). The person
            #                is already authenticated; we meter the same subject,
            #                under the same key as a portal sign-in (see above).
            if kind in ("identity", "access") and sub:
                prefix = "v" if kind == "identity" else "u"
                return Identity(key=f"{prefix}:{sub}", email=claims.get("email"),
                                verified=True)
    return Identity(key=f"u:{principal.user_id}", verified=False)


async def state(db: AsyncSession, *, school_id: str, identity: str, persona: str,
                limit: int) -> TrialState:
    """Read-only: what the caller has spent. Creates nothing."""
    row = (await db.execute(
        text("""
            SELECT used, plan FROM ai_chat_trials
             WHERE school_id = :school AND identity = :identity AND persona = :persona
        """),
        {"school": school_id, "identity": identity, "persona": persona},
    )).first()
    if row is None:
        return TrialState(used=0, limit=limit)
    return TrialState(used=int(row.used), limit=limit, plan=str(row.plan))


async def claim(db: AsyncSession, *, school_id: str, identity: str, persona: str,
                limit: int, email: str | None = None) -> tuple[bool, TrialState]:
    """Take one chat off the trial. Returns (granted, state after the attempt).

    One statement, so two chats sent at the same moment cannot both read "3 used"
    and both be allowed. The conditional ``DO UPDATE ... WHERE`` is what makes it
    a claim rather than a count: when the caller is out, no row is updated and
    nothing is returned, so a blocked attempt does not inflate the counter past
    the cap and the number shown to the user stays honest.

    ``limit <= 0`` means "no gate" and must be granted here too. It was not: the
    condition was only ``used < :limit``, which is never true for a limit of 0,
    so a person who had already spent their four stayed locked even after the
    gate was switched off for their school — TrialState said "unlimited" while
    the claim said no.
    """
    granted = (await db.execute(
        text("""
            INSERT INTO ai_chat_trials AS t (school_id, identity, persona, used, email)
            VALUES (:school, :identity, :persona, 1, :email)
            ON CONFLICT (school_id, identity, persona) DO UPDATE
               SET used = t.used + 1,
                   updated_at = now(),
                   email = COALESCE(t.email, EXCLUDED.email)
             WHERE t.plan <> 'free' OR :limit <= 0 OR t.used < :limit
            RETURNING used, plan
        """),
        {"school": school_id, "identity": identity, "persona": persona,
         "email": email, "limit": limit},
    )).first()

    if granted is not None:
        return True, TrialState(used=int(granted.used), limit=limit, plan=str(granted.plan))
    # Nothing updated: either the cap is reached, or a concurrent insert won the
    # race. Re-read rather than assume which.
    return False, await state(db, school_id=school_id, identity=identity,
                              persona=persona, limit=limit)


async def refund(db: AsyncSession, *, school_id: str, identity: str, persona: str) -> None:
    """Give a claimed chat back, for a question that was never actually answered.

    The claim is taken before the model runs, which is the only order that can
    stop the fifth question being paid for. The cost of that order is this: when
    the provider is down, the caller gets an apology AND is one question poorer
    for it. Four free questions is little enough that spending one on "the
    assistant is unavailable right now" is the difference between a trial and an
    annoyance.

    Guarded with GREATEST(used - 1, 0) so a refund can never drive the counter
    negative and hand out a fifth chat.
    """
    await db.execute(
        text("""
            UPDATE ai_chat_trials
               SET used = GREATEST(used - 1, 0), updated_at = now()
             WHERE school_id = :school AND identity = :identity AND persona = :persona
        """),
        {"school": school_id, "identity": identity, "persona": persona},
    )


def locked_message(persona: str, limit: int = 4) -> str:
    """What the assistant says instead of answering the fifth question.

    One credit is one question — deliberately, so the allowance can be stated as
    a promise rather than an estimate. The real cost of a question varies by
    about 2.5x depending on how much data it has to read, and that variance is
    carried by us in the ledger, not passed to a person trying to count what they
    have left.
    """
    return (
        f"You've used all {limit} of your free credits in this portal.\n\n"
        "One credit is one question. To keep chatting, take a membership — "
        "book a demo or ask us about Plus, and we'll set your school up across "
        "every portal."
    )


__all__ = ["Identity", "TrialState", "claim", "identity_of", "locked_message",
           "refund", "state"]
