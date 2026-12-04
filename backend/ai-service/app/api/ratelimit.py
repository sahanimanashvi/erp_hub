"""Per-person limits on the AI routes that spend money.

The school's plan caps what a SCHOOL spends in a month (the governor here, or
the central gateway). Nothing capped how fast one PERSON could spend it: a
script holding one student's token could call the lesson, voice or picture
routes in a loop and use the whole school's month in an afternoon, or run the
bill up without end where no allowance is set. These count each person's calls
per minute and per day, per family of routes.

Keyed by the signed-in user id, not by address: a school sits behind one NAT,
so an address limit would either be useless or stop a whole class at once.
``skolar_common.ratelimit.RateLimiter`` counts by address; this is its
per-person twin, on the same Redis and the same self-repairing counter
(``_bump``). It fails open the same way, because a Redis outage must not take
the tutor down mid-lesson. The numbers are settings (``AI_*_PER_MINUTE`` /
``AI_*_PER_DAY``); 0 turns one off.

One person is one user id. On the public demo many visitors share one seeded
account, so they share its allowance too.
"""

from __future__ import annotations

import logging

from fastapi import Depends
from skolar_common.exceptions import TooManyRequestsError
from skolar_common.ratelimit import _bump
from skolar_common.rbac import Principal
from starlette.requests import Request

from app.api.deps import current_principal
from app.settings import get_settings

log = logging.getLogger("skolar.ai.ratelimit")

_MINUTE = 60
_DAY = 86_400


class UserRateLimiter:
    """A FastAPI dependency: ``dependencies=[Depends(limiter)]``."""

    def __init__(self, *, scope: str, per_minute: int, per_day: int) -> None:
        self.scope = scope
        self.per_minute = per_minute
        self.per_day = per_day

    async def __call__(self, request: Request,
                       principal: Principal = Depends(current_principal)) -> None:
        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return  # not wired: fail open, as RateLimiter does
        for limit, seconds, window, message in (
            (self.per_minute, _MINUTE, "m",
             "You're asking the AI too quickly. Wait a minute and try again."),
            (self.per_day, _DAY, "d",
             "You've reached today's limit for the AI. Try again tomorrow."),
        ):
            if limit <= 0:
                continue
            key = f"rl:ai:{self.scope}:{window}:{principal.user_id}"
            try:
                count, ttl = await _bump(redis, key, seconds)
            except Exception:  # noqa: BLE001 — fail open; the 429 is raised outside
                log.warning("ratelimit backend unavailable (scope %s)", self.scope)
                return
            # Checked window by window, so calls refused for going too fast in
            # one minute are not also taken off the day's allowance.
            if count > limit:
                raise TooManyRequestsError(
                    message,
                    details={"retry_after": max(ttl, 1), "limit": limit,
                             "window_seconds": seconds},
                )


_s = get_settings()

#: The AI tutor: a typed question, a lesson, a streamed lesson.
tutor = UserRateLimiter(scope="tutor", per_minute=_s.ai_user_per_minute,
                        per_day=_s.ai_user_per_day)
#: The lesson's voice: one call per step read aloud (a lesson has up to 14).
speech = UserRateLimiter(scope="speech", per_minute=_s.ai_speech_per_minute,
                         per_day=_s.ai_speech_per_day)
#: Pictures a lesson asks for: the dearest call per request.
picture = UserRateLimiter(scope="picture", per_minute=_s.ai_picture_per_minute,
                          per_day=_s.ai_picture_per_day)
#: The portal assistant (chat widget).
assistant = UserRateLimiter(scope="assistant", per_minute=_s.ai_user_per_minute,
                            per_day=_s.ai_user_per_day)
#: The teacher's AI tools: drafting, and reading the board.
tools = UserRateLimiter(scope="tools", per_minute=_s.ai_user_per_minute,
                        per_day=_s.ai_user_per_day)
#: Homework marking. The ERP marks each hand-in under the teacher who set the
#: task, so a class submitting at the deadline lands on one teacher at once.
grading = UserRateLimiter(scope="grading", per_minute=_s.ai_grading_per_minute,
                          per_day=_s.ai_grading_per_day)
