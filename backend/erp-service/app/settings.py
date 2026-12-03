"""erp-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class ErpSettings(BaseServiceSettings):
    service_name: str = "erp-service"
    service_port: int = 8003

    # ---- Zoom (Server-to-Server OAuth) ----
    # Unset means the Online Class module still works, it just does not book a
    # meeting: a class saves with zoom_status "none" and no join link. That is
    # what lets the module ship before a school has connected Zoom.
    zoom_account_id: str | None = None
    zoom_client_id: str | None = None
    zoom_client_secret: str | None = None
    # The Zoom user meetings are created under. "me" is the token's own account,
    # which is right when a school books everything from one Zoom login.
    zoom_host_email: str | None = None
    # Zoom needs the wall-clock time it is given to be anchored somewhere.
    zoom_timezone: str = "Asia/Kolkata"

    # The school's own clock. Timestamps are stored in UTC, so anything written
    # out for a person to read — the time in a notification, say — has to be put
    # back into this before it is formatted, or a 4:30 pm meeting is announced
    # at 11:00 am (OC-141).
    school_timezone: str = "Asia/Kolkata"

    # ---- Live classroom (self-hosted LiveKit) ----
    # The address browsers connect to (wss://live.example.com). Unset keeps the
    # Online Class module on Zoom / pasted links, exactly as before.
    livekit_url: str | None = None
    # How this server reaches LiveKit's API; derived from livekit_url when unset.
    livekit_api_url: str | None = None
    livekit_api_key: str | None = None
    livekit_api_secret: str | None = None
    # Recording. The recorder (LiveKit Egress) writes into egress_dir inside its
    # own container; the same folder is mounted on this server at recordings_dir.
    livekit_recordings_dir: str | None = None
    livekit_egress_dir: str = "/out"
    # The page the recorder opens to lay out board + teacher video. Must be
    # reachable from the recorder's container. Defaults to the staff portal's.
    livekit_recorder_url: str | None = None
    # Where the portals live, for the join link in a WhatsApp message.
    # Defaults to student.<PORTAL_DOMAIN> etc.
    portal_domain: str | None = None
    student_portal_url: str | None = None
    parent_portal_url: str | None = None
    teacher_portal_url: str | None = None
    # Minutes before a class starts that the reminder goes out; 0 turns it off.
    class_reminder_minutes: int = 15

    # ---- Bus GPS ----
    # Which provider bus positions come from: "traccar" (default) or
    # "fleettrack". See app/services/gps/. With the chosen provider's settings
    # unset, tracking stays on the office's manual position entry, as before.
    gps_provider: str | None = None
    # Self-hosted Traccar (infra/traccar/). An API token (Traccar: Settings >
    # Preferences > Token) or a user/password.
    traccar_url: str | None = None
    traccar_token: str | None = None
    traccar_user: str | None = None
    traccar_password: str | None = None
    # Fleettrack's API (app/services/gps/fleettrack.py): the address and the
    # credentials from Fleettrack's API letter.
    fleettrack_api_url: str | None = None
    fleettrack_api_key: str | None = None
    fleettrack_user: str | None = None
    fleettrack_password: str | None = None

    # ---- AI marking of homework ----
    # Where the AI service lives. Under the single-port backend both services
    # run in one process, so this is the same host the request arrived on.
    ai_service_url: str = "http://localhost:8000"
    # Where the content bank lives, for matching a school's subjects to it
    # (app/content_bank.py). Same process, same reasoning as ai_service_url.
    content_service_url: str = "http://localhost:8000"
    # Off means submissions are stored exactly as before and no mark is written.
    # A school that has not connected an Anthropic key should leave this off
    # rather than collect failed grading attempts on every submission.
    ai_grading_enabled: bool = True


@lru_cache
def get_settings() -> ErpSettings:
    return ErpSettings()  # type: ignore[call-arg]
