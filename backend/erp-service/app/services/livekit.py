"""LiveKit — the self-hosted media server behind the live classroom.

Three things talk to it from here:

  * access tokens: a signed JWT per person per class, carrying what they may do
    in the room (publish camera/mic, share a screen, send board strokes, run
    the room). The media server enforces the grant, so a student's browser
    cannot give itself a teacher's rights.
  * the server API (Twirp over HTTP): create and close rooms, mute or remove a
    participant, change what a participant may publish, start/stop recording.
  * webhooks: LiveKit calls back when people join and leave (attendance) and
    when a recording finishes. Each call is a JWT signed with our secret over
    the body's SHA-256, verified before anything is believed.

No SDK: the token is HS256 via PyJWT and the API is JSON over httpx — both
already dependencies — so there is nothing new to install on a school server.
"""

from __future__ import annotations

import base64
import hashlib
import json
import time
from dataclasses import dataclass

import httpx
import jwt

from app.settings import get_settings

ROLES = ("teacher", "admin", "student", "parent", "recorder")


class LiveKitError(Exception):
    pass


@dataclass(frozen=True)
class Grant:
    can_publish: bool
    can_publish_data: bool
    sources: tuple[str, ...]
    room_admin: bool = False
    hidden: bool = False


# What each kind of person may do in a class. Students may turn on their camera
# and microphone (the teacher can mute, lock mics, or remove them) but never
# share a screen; parents watch and listen alongside their child.
GRANTS: dict[str, Grant] = {
    "teacher": Grant(
        True, True, ("camera", "microphone", "screen_share", "screen_share_audio"), True
    ),
    "admin": Grant(
        True, True, ("camera", "microphone", "screen_share", "screen_share_audio"), True
    ),
    "student": Grant(True, True, ("camera", "microphone")),
    "parent": Grant(False, False, ()),
    "recorder": Grant(False, False, (), hidden=True),
}


def configured() -> bool:
    s = get_settings()
    return bool(s.livekit_url and s.livekit_api_key and s.livekit_api_secret)


def recording_configured() -> bool:
    return configured() and bool(get_settings().livekit_recordings_dir)


def api_url() -> str:
    s = get_settings()
    if s.livekit_api_url:
        return s.livekit_api_url.rstrip("/")
    url = (s.livekit_url or "").rstrip("/")
    return "http" + url[2:] if url.startswith("ws") else url


def room_name(class_id) -> str:
    return f"class-{class_id}"


def class_id_of(room: str) -> str | None:
    return room[len("class-") :] if room and room.startswith("class-") else None


def identity(role: str, user_id) -> str:
    return f"{role}_{user_id}"


def parse_identity(ident: str) -> tuple[str | None, str | None]:
    role, _, uid = (ident or "").partition("_")
    return (role, uid) if role in ROLES and uid else (None, None)


def access_token(
    *, room: str, role: str, user_id, name: str, metadata: dict | None = None, ttl: int = 6 * 3600
) -> str:
    """The JWT a browser presents to join ``room`` as ``role``."""
    s = get_settings()
    g = GRANTS[role]
    now = int(time.time())
    ident = identity(role, user_id)
    video = {
        "room": room,
        "roomJoin": True,
        "canSubscribe": True,
        "canPublish": g.can_publish,
        "canPublishData": g.can_publish_data,
        "canUpdateOwnMetadata": True,
    }
    if g.can_publish:
        video["canPublishSources"] = list(g.sources)
    if g.room_admin:
        video["roomAdmin"] = True
    if g.hidden:
        video["hidden"] = True
    claims = {
        "iss": s.livekit_api_key,
        "sub": ident,
        "jti": ident,
        "name": name,
        "nbf": now - 10,
        "exp": now + ttl,
        "video": video,
        "metadata": json.dumps(metadata or {}),
    }
    return jwt.encode(claims, s.livekit_api_secret, algorithm="HS256")


def _server_token(room: str | None = None, *, record: bool = False) -> str:
    s = get_settings()
    now = int(time.time())
    video: dict = {"roomCreate": True, "roomList": True, "roomAdmin": True}
    if room:
        video["room"] = room
    if record:
        video["roomRecord"] = True
    return jwt.encode(
        {"iss": s.livekit_api_key, "nbf": now - 10, "exp": now + 600, "video": video},
        s.livekit_api_secret,
        algorithm="HS256",
    )


async def _call(
    service: str, method: str, body: dict, *, room: str | None = None, record: bool = False
) -> dict:
    if not configured():
        raise LiveKitError("The live classroom server is not configured.")
    url = f"{api_url()}/twirp/livekit.{service}/{method}"
    headers = {"Authorization": f"Bearer {_server_token(room, record=record)}"}
    try:
        async with httpx.AsyncClient(timeout=15) as c:
            r = await c.post(url, json=body, headers=headers)
    except httpx.HTTPError as e:
        raise LiveKitError(
            f"The live classroom server could not be reached ({type(e).__name__})."
        ) from e
    if r.status_code >= 400:
        try:
            msg = r.json().get("msg") or r.text
        except ValueError:
            msg = r.text
        raise LiveKitError(f"Live classroom server refused {method}: {msg[:200]}")
    return r.json() if r.content else {}


async def create_room(
    room: str, *, metadata: dict | None = None, max_participants: int = 0
) -> dict:
    return await _call(
        "RoomService",
        "CreateRoom",
        {
            "name": room,
            # Kept open a while after the last person leaves, so a teacher whose
            # connection drops comes back to the same class.
            "empty_timeout": 30 * 60,
            "departure_timeout": 10 * 60,
            "max_participants": max_participants,
            "metadata": json.dumps(metadata or {}),
        },
        room=room,
    )


async def delete_room(room: str) -> None:
    try:
        await _call("RoomService", "DeleteRoom", {"room": room}, room=room)
    except LiveKitError as e:
        # Already gone (it emptied and timed out, or the server restarted) is
        # what closing it was for.
        if not any(w in str(e).lower() for w in ("not found", "does not exist")):
            raise


async def update_room_metadata(room: str, metadata: dict) -> None:
    await _call(
        "RoomService",
        "UpdateRoomMetadata",
        {"room": room, "metadata": json.dumps(metadata)},
        room=room,
    )


async def list_participants(room: str) -> list[dict]:
    out = await _call("RoomService", "ListParticipants", {"room": room}, room=room)
    return out.get("participants") or []


async def remove_participant(room: str, ident: str) -> None:
    await _call("RoomService", "RemoveParticipant", {"room": room, "identity": ident}, room=room)


async def mute_track(room: str, ident: str, track_sid: str, muted: bool = True) -> None:
    await _call(
        "RoomService",
        "MutePublishedTrack",
        {"room": room, "identity": ident, "track_sid": track_sid, "muted": muted},
        room=room,
    )


async def set_publish(room: str, ident: str, role: str, allowed: bool) -> None:
    """Allow or stop one participant publishing (lock a student's mic and camera)."""
    g = GRANTS[role]
    await _call(
        "RoomService",
        "UpdateParticipant",
        {
            "room": room,
            "identity": ident,
            "permission": {
                "can_subscribe": True,
                "can_publish": bool(allowed and g.can_publish),
                "can_publish_data": g.can_publish_data,
                "can_publish_sources": [s.upper() for s in g.sources] if allowed else [],
                "can_update_metadata": True,
            },
        },
        room=room,
    )


async def start_recording(room: str, *, recorder_url: str, filepath: str) -> str:
    """Start recording the room through our own layout page; returns the egress id."""
    out = await _call(
        "Egress",
        "StartRoomCompositeEgress",
        {
            "room_name": room,
            "layout": "board",
            "custom_base_url": recorder_url,
            "file_outputs": [{"file_type": "MP4", "filepath": filepath}],
        },
        room=room,
        record=True,
    )
    eid = out.get("egress_id")
    if not eid:
        raise LiveKitError("The recorder did not start.")
    return eid


async def stop_recording(egress_id: str) -> None:
    try:
        await _call("Egress", "StopEgress", {"egress_id": egress_id}, record=True)
    except LiveKitError as e:
        # Already finished (the room closed first) is the goal, not a failure.
        if "cannot be stopped" not in str(e).lower() and "not found" not in str(e).lower():
            raise


def verify_webhook(body: bytes, auth_header: str | None) -> dict:
    """The webhook event, if it was really signed by our LiveKit; else LiveKitError."""
    s = get_settings()
    token = (auth_header or "").removeprefix("Bearer ").strip()
    if not token or not s.livekit_api_secret:
        raise LiveKitError("Unsigned webhook.")
    try:
        claims = jwt.decode(
            token,
            s.livekit_api_secret,
            algorithms=["HS256"],
            options={"verify_aud": False},
            leeway=60,
        )
    except jwt.PyJWTError as e:
        raise LiveKitError("Webhook signature is not valid.") from e
    if claims.get("iss") != s.livekit_api_key:
        raise LiveKitError("Webhook is from another key.")
    digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
    if claims.get("sha256") != digest:
        raise LiveKitError("Webhook body does not match its signature.")
    return json.loads(body or b"{}")


__all__ = [
    "GRANTS",
    "LiveKitError",
    "access_token",
    "api_url",
    "class_id_of",
    "configured",
    "create_room",
    "delete_room",
    "identity",
    "list_participants",
    "mute_track",
    "parse_identity",
    "recording_configured",
    "remove_participant",
    "room_name",
    "set_publish",
    "start_recording",
    "stop_recording",
    "update_room_metadata",
    "verify_webhook",
]
