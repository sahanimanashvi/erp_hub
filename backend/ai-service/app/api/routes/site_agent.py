"""The website assistant's transport.

The agent loop lives in ``app.site_agent``; this is the wire between it and the
principal's browser. Three verbs and a stream:

    POST   /api/ai/site/session            open one, get an id
    GET    /api/ai/site/session/{id}/stream  server-sent events: words, and ops
    POST   /api/ai/site/session/{id}/message a user turn
    POST   /api/ai/site/session/{id}/build   build the site from the principal's form
    POST   /api/ai/site/session/{id}/stop    interrupt the turn in flight
    DELETE /api/ai/site/session/{id}         close it, and its subprocess

Server-sent events rather than a websocket because the traffic is one way —
Claude's words, and a nudge to refresh the preview after each write — and SSE
survives the portal's /api rewrite without any proxy configuration. The small
amount of upward traffic (a message, a build) is an ordinary POST.

The stream used to carry editing *operations* the browser had to apply and
acknowledge, back when a page was a list of blocks the editor held in state.
Pages are written documents now, so the assistant writes them through the CMS
API directly and the browser only has to reload what it is showing.

The stream is opened with ``fetch`` on the browser side, not ``EventSource``:
EventSource cannot carry an Authorization header, and this stream can drive
every page of a school's website.

**Who may use it.** Every route here is the school's principal's (or the
platform super admin's) only. Each session is a Claude CLI subprocess that
writes the school's website with the caller's token; it used to be open to any
signed-in user — a student could start subprocesses, and point the importer at
URLs. A session is also tied to the school it was opened in, a user can hold
only a few at once, and the address the tools call back on is this server's own
socket, never a Host header the caller wrote.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from skolar_common.exceptions import ForbiddenError, NotFoundError, TooManyRequestsError
from skolar_common.rbac import Principal, Role

from app import site_agent, site_import
from app.site_api import SiteApi
from app.api.deps import active_school_id, current_principal
from app.settings import get_settings

router = APIRouter(prefix="/api/ai/site", tags=["site-assistant"])
log = logging.getLogger("skolar.site_agent")
_settings = get_settings()

# Long enough that a quiet stream is not mistaken for a dead one by any proxy in
# the path, short enough that the browser notices a real disconnection.
KEEPALIVE_SECONDS = 15

#: Who may drive the website assistant: it rewrites the school's public website
#: and runs a subprocess per session, so it is the head of the school's tool.
EDITOR_ROLES = frozenset({Role.PRINCIPAL, Role.SUPERADMIN})
#: Editor tabs one person may hold open at once. Each is a subprocess.
MAX_SESSIONS_PER_USER = 3


async def site_editor(principal: Principal = Depends(current_principal)) -> Principal:
    """The school's principal (or the super admin, inside a school), and nobody else."""
    if principal.role not in EDITOR_ROLES:
        raise ForbiddenError("Only the school's principal can use the website assistant.")
    active_school_id(principal)  # a school must be selected: the site is a school's
    return principal


class OpenIn(BaseModel):
    """Nothing yet — the editor's state arrives with each message instead, so a
    session survives the principal switching pages."""


class MessageIn(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    # The editor's state at the moment they hit send. Not stored on the session:
    # by the time Claude reads it via read_page it may already be stale, and the
    # tool round-trip is the authoritative read.
    context: dict | None = None


class BriefPhoto(BaseModel):
    """One uploaded photograph, and what the principal said it shows."""

    url: str = Field(default="", max_length=2000)
    caption: str = Field(default="", max_length=300)


class BriefIn(BaseModel):
    """The website form, as the principal filled it in.

    Spelled out field by field rather than accepted as a free dict, because
    every one of these ends up inside a prompt: a declared field is one with a
    length on it, and an undeclared one is however much text a browser felt like
    posting. Everything is optional — a principal who answers three questions
    and presses Build gets a site built from three answers.
    """

    # Who the school is.
    school_name: str = Field(default="", max_length=300)
    tagline: str = Field(default="", max_length=300)
    board: str = Field(default="", max_length=200)
    grades: str = Field(default="", max_length=200)
    established: str = Field(default="", max_length=100)
    about: str = Field(default="", max_length=4000)
    strengths: str = Field(default="", max_length=4000)

    # How a parent reaches them.
    address: str = Field(default="", max_length=1000)
    phone: str = Field(default="", max_length=300)
    email: str = Field(default="", max_length=300)
    timings: str = Field(default="", max_length=300)
    admissions: str = Field(default="", max_length=4000)

    # The website they already have, if any. Validated properly in web_reader,
    # which has to resolve the host anyway to refuse private addresses.
    existing_url: str = Field(default="", max_length=2000)

    # What they want built, and how it should look.
    pages: list[str] = Field(default_factory=list, max_length=40)
    extra_pages: str = Field(default="", max_length=1000)
    style: str = Field(default="", max_length=300)
    colours: str = Field(default="", max_length=300)
    notes: str = Field(default="", max_length=4000)

    # The photographs they uploaded on the form. Already in the media library by
    # the time this arrives — the browser uploads them through the ordinary
    # media route as they are chosen — so these are captions and URLs for the
    # assistant to match up, not image data.
    photos: list[BriefPhoto] = Field(default_factory=list, max_length=120)


def _self_url(request: Request) -> str:
    """This server's own address, for the assistant's tools to call back on.

    Configured (``SITE_AGENT_SELF_URL``) or the socket the request arrived on —
    never the request's ``Host`` header. The tools send the principal's token to
    this address, so taking it from a header the caller writes let a caller
    point those requests (token and all) at any host the server can reach.

    ``request.base_url`` reports the scheme uvicorn saw, and behind nginx that
    is always ``http`` — TLS was terminated at the proxy. The tools then called
    back in over http, nginx answered 301 to https, and httpx does not follow
    redirects by default: the block catalogue came back empty (so the assistant
    could not add a single block) and every image import parsed a redirect page
    as JSON. Both looked like the model failing. Neither was.

    ``x-forwarded-proto`` is the proxy saying what the client actually used, so
    it wins when present. The redirect-following in the callers stays as well —
    two cheap guards for a failure this quiet.

    Except when the request came in on loopback, which is every request since
    the website proxies ``/api`` to this server (one origin): the host is then
    ``127.0.0.1:8000`` while the forwarded proto still says ``https``, and the
    tools spoke TLS to a plain-http port — "[SSL: RECORD_LAYER_FAILURE]" on every
    call (WEBS-038). So a loopback request calls back on the socket it arrived
    on, over http, with no proxy in between.

    The same is now true of every request: the socket the server accepted it on
    is an address this server listens on, over plain http, whatever proxy
    terminated TLS in front of it. Only a server with no socket address (a unix
    socket) falls back to the request's own base URL, and a deployment like that
    should set ``SITE_AGENT_SELF_URL``.
    """
    configured = (os.getenv("SITE_AGENT_SELF_URL") or "").strip().rstrip("/")
    if configured:
        return configured
    server = request.scope.get("server")
    if server and server[0] and server[1]:
        host = server[0]
        if host in ("0.0.0.0", "::"):
            host = "127.0.0.1" if host == "0.0.0.0" else "::1"
        host = f"[{host}]" if ":" in host else host
        return f"http://{host}:{server[1]}"
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip()
    base = str(request.base_url).rstrip("/")
    if proto in ("http", "https"):
        base = f"{proto}://{base.split('://', 1)[-1]}"
    return base


def _require(
    session_id: str, principal: Principal, request: Request | None = None
) -> site_agent.EditorSession:
    session = site_agent.get(session_id, user_id=principal.user_id)
    # Tied to the school it was opened in, too: a token for another school must
    # not be swapped into a session that is writing this one's website.
    if session is None or (
        not principal.is_superadmin and str(session.school_id) != str(principal.school_id)
    ):
        raise NotFoundError("That editing session is no longer open. Reload the editor.")
    # Any touch from the browser carries a current token; take it. See
    # EditorSession.rebind — the one the session opened with is good for fifteen
    # minutes, and a site takes longer than that to build.
    if request is not None:
        bearer = (request.headers.get("authorization") or "").removeprefix("Bearer ").strip()
        if bearer and bearer != session.bearer:
            session.rebind(bearer=bearer, base_url=_self_url(request))
    return session


@router.post("/session", status_code=status.HTTP_201_CREATED)
async def open_session(
    body: OpenIn,
    request: Request,
    principal: Principal = Depends(site_editor),
) -> dict:
    school_id = active_school_id(principal)

    bearer = (request.headers.get("authorization") or "").removeprefix("Bearer ").strip()
    base = _self_url(request)

    # Reopening the editor while a build is running rejoins that build rather
    # than starting a second one. Without this, a principal who closed the tab
    # and came back would have two agents writing the same school's pages past
    # each other, and would be watching the one that was not doing the work.
    running = site_agent.find_live_build(school_id=school_id, user_id=principal.user_id)
    if running is not None:
        running.rebind(bearer=bearer, base_url=base)
        log.info("site_agent rejoined a build in progress")
        return {"session_id": running.id, "live": site_agent.live_count(), "resumed": True}

    # Reap first, so a principal's abandoned tabs do not count against them.
    await site_agent.reap()
    mine = [s for s in site_agent._sessions.values() if str(s.user_id) == str(principal.user_id)]
    if len(mine) >= MAX_SESSIONS_PER_USER:
        raise TooManyRequestsError(
            "The website assistant is already open in other tabs. Close one and try again."
        )

    session = site_agent.new_session(school_id=school_id, user_id=principal.user_id)
    # Every write the assistant makes goes back through the ordinary
    # permission-checked routes carrying this token, so it can do exactly what
    # the principal who opened the editor could do and nothing more.
    session.bearer = bearer
    session.base_url = base
    session.api = SiteApi(base_url=base, bearer=bearer)
    try:
        session.client = site_agent.build_client(session, model=_settings.ai_model)
        await session.client.connect()
    except Exception as exc:  # noqa: BLE001 — a missing CLI is a sentence, not a 500
        await site_agent.end(session.id)
        log.exception("site_agent session failed to start")
        return {"session_id": None, "error": site_agent.friendly_error(exc)}

    # Housekeeping runs on the same footfall that creates sessions, so an idle
    # server has no timer and a busy one cannot accumulate dead subprocesses.
    reaped = await site_agent.reap()
    if reaped:
        log.info("site_agent reaped %d idle session(s)", reaped)

    return {"session_id": session.id, "live": site_agent.live_count()}


@router.get("/session/{session_id}/stream")
async def stream(
    session_id: str,
    request: Request,
    principal: Principal = Depends(site_editor),
) -> StreamingResponse:
    session = _require(session_id, principal, request)
    session.attached = True

    async def events():
        # Tells the browser the stream is live before anything happens on it —
        # without it a first message can be sent into a stream the server has
        # accepted but not yet begun flushing.
        yield "event: ready\ndata: {}\n\n"
        # A build runs on the server and outlives its stream. When a browser
        # reconnects — a slept laptop, a proxy timeout, a changed network — it
        # knows nothing about the run still going, and would sit in front of a
        # progress bar frozen at whatever it last saw. Hand it the run's state
        # so it can redraw the panel and carry on watching.
        job = session.import_job
        if job is not None:
            yield f"event: import_resumed\ndata: {json.dumps(job.snapshot())}\n\n"
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(session.events.get(), KEEPALIVE_SECONDS)
                except TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                yield f"event: {item['event']}\ndata: {json.dumps(item['data'])}\n\n"
        finally:
            session.attached = False

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            # nginx buffers proxied responses by default, which would hold every
            # event until the turn ended — the exact opposite of the point.
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.post("/session/{session_id}/message")
async def send_message(
    session_id: str,
    body: MessageIn,
    request: Request,
    principal: Principal = Depends(site_editor),
) -> dict:
    session = _require(session_id, principal, request)
    if session.turn is not None and not session.turn.done():
        return {"accepted": False, "reason": "still working on the last one"}

    prompt = body.message
    if body.context:
        # Prepended rather than sent as a separate turn: it is context for this
        # question, not a question of its own, and Claude re-reads the live page
        # through read_page anyway.
        prompt = (
            "The principal is editing this page right now:\n"
            f"{json.dumps(body.context)[:20000]}\n\n"
            f"They said: {body.message}"
        )

    # Fire and forget: the turn writes to the SSE stream as it goes, and the HTTP
    # request that started it must not stay open for its whole duration.
    session.turn = asyncio.create_task(site_agent.run_turn(session, prompt))
    return {"accepted": True}


@router.post("/session/{session_id}/build")
async def start_build(
    session_id: str,
    body: BriefIn,
    request: Request,
    principal: Principal = Depends(site_editor),
) -> dict:
    """Build the school's website from the form they just filled in.

    If they gave the address of a site they already have, it is read and
    rebuilt; if they did not, the pages are written from their answers and the
    photographs they uploaded. Either way it is the same run from here.

    It runs on the same session as the chat, deliberately. This is not a
    separate machine that writes to the database — it is the assistant being
    given a long brief, so every page it writes lands in the preview the
    principal is watching and stays a draft until they publish. It also means
    they can interrupt it and simply talk to it.
    """
    session = _require(session_id, principal, request)
    if session.turn is not None and not session.turn.done():
        return {"accepted": False, "reason": "the assistant is already working"}
    if not session.attached:
        # Progress reaches the editor through the SSE stream. Starting a build
        # before the browser is listening would build a site nobody watched.
        return {"accepted": False, "reason": "the editor is not connected yet"}

    # Fire and forget: progress goes out on the stream, and this request must not
    # stay open for the quarter of an hour a fifteen-page site takes to build.
    session.turn = asyncio.create_task(site_import.run(session, body.model_dump()))
    return {"accepted": True}


@router.post("/session/{session_id}/stop")
async def stop(
    session_id: str,
    principal: Principal = Depends(site_editor),
) -> dict:
    session = _require(session_id, principal)
    # Told before the interrupt, not after: an import is a loop of turns, and
    # cancelling the task it is awaiting must not let the loop start page nine.
    if session.import_job is not None:
        session.import_job.cancelled = True
    if session.client is not None:
        try:
            await session.client.interrupt()
        except Exception:  # noqa: BLE001 — a turn that already ended is not an error
            log.debug("site_agent interrupt failed", exc_info=True)
    if session.turn and not session.turn.done():
        session.turn.cancel()
    return {"stopped": True}


@router.post("/session/{session_id}/keepalive")
async def keepalive(
    session_id: str,
    request: Request,
    principal: Principal = Depends(site_editor),
) -> dict:
    """Hand the session a current token, and say whether it is still building.

    Called by the editor every few minutes while a build runs. The whole point
    is the token refresh in ``_require``: a build outlives the fifteen-minute
    access token it started with, and without this every write past that point
    fails with a 401 that reads, from the transcript, like the model giving up.
    """
    session = _require(session_id, principal, request)
    return {"ok": True, "building": session.building}


@router.delete("/session/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def close_session(
    session_id: str,
    principal: Principal = Depends(site_editor),
) -> None:
    """Close the editor. A build in flight is NOT cancelled.

    This is sent when the editor unmounts — a closed tab, a reload, a click on
    another page. It used to end the session outright, which cancelled the turn
    and killed a running build wherever it had got to: a principal who closed
    the tab eight pages into a fourteen-page site came back to a half-written
    website and nothing to say what had happened. Worse, it was the wrong way
    round — a browser that *crashed* never sent this, so the accident let the
    build finish while the deliberate action destroyed it.

    Stopping a build is a decision, and it has its own button: POST /stop.
    """
    session = _require(session_id, principal)
    if session.building:
        # Let it finish. Nobody is listening, but the pages are still being
        # written into the principal's own draft, and they can reopen the editor
        # and rejoin it. The reaper leaves a building session alone and collects
        # it once the run is over and it has gone idle.
        session.attached = False
        log.info("site_agent editor closed while building; the build continues")
        return
    await site_agent.end(session_id)
