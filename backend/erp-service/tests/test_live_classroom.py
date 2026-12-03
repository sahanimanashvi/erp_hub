"""The live classroom's pure parts: tokens per role, webhook signatures, notices.

The room calls themselves run against a real LiveKit in the end-to-end check;
what is pinned here is what each kind of person is allowed to do, that a forged
callback is refused, and what families are told.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
import time
from datetime import date
from datetime import time as dtime
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import jwt  # noqa: E402
import pytest  # noqa: E402
from app import class_notices  # noqa: E402
from app.models import OnlineClass  # noqa: E402
from app.services import livekit  # noqa: E402
from app.settings import get_settings  # noqa: E402

KEY, SECRET = "k1", "s" * 40


@pytest.fixture(autouse=True)
def lk_env(monkeypatch):
    monkeypatch.setenv("LIVEKIT_URL", "wss://live.example.test")
    monkeypatch.setenv("LIVEKIT_API_KEY", KEY)
    monkeypatch.setenv("LIVEKIT_API_SECRET", SECRET)
    monkeypatch.setenv("PORTAL_DOMAIN", "school.test")
    for v in ("STUDENT_PORTAL_URL", "PARENT_PORTAL_URL", "TEACHER_PORTAL_URL", "PORTAL_DOMAIN_"):
        monkeypatch.delenv(v, raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def grants(role):
    tok = livekit.access_token(room="class-1", role=role, user_id="u1", name="N")
    return jwt.decode(tok, SECRET, algorithms=["HS256"])


def test_configured_and_api_address():
    assert livekit.configured()
    assert livekit.api_url() == "https://live.example.test"


def test_teacher_runs_the_room():
    c = grants("teacher")
    v = c["video"]
    assert c["iss"] == KEY and c["sub"] == "teacher_u1"
    assert v["room"] == "class-1" and v["roomAdmin"] and v["canPublishData"]
    assert "screen_share" in v["canPublishSources"]


def test_student_speaks_but_cannot_share_a_screen_or_run_the_room():
    v = grants("student")["video"]
    assert v["canPublish"] and set(v["canPublishSources"]) == {"camera", "microphone"}
    assert "roomAdmin" not in v


def test_parent_only_watches_and_recorder_is_hidden():
    p = grants("parent")["video"]
    assert not p["canPublish"] and not p["canPublishData"] and "canPublishSources" not in p
    assert grants("recorder")["video"]["hidden"] is True


def test_identities_round_trip():
    assert livekit.parse_identity(livekit.identity("student", "abc")) == ("student", "abc")
    assert livekit.parse_identity("hacker_abc") == (None, None)
    assert livekit.class_id_of(livekit.room_name("x-1")) == "x-1"
    assert livekit.class_id_of("other") is None


def _signed(body: bytes, *, key=KEY, secret=SECRET, digest=None) -> str:
    now = int(time.time())
    sha = digest or base64.b64encode(hashlib.sha256(body).digest()).decode()
    return jwt.encode({"iss": key, "nbf": now - 5, "exp": now + 60, "sha256": sha}, secret, "HS256")


def test_a_real_webhook_is_believed():
    body = json.dumps({"event": "participant_joined"}).encode()
    assert livekit.verify_webhook(body, _signed(body))["event"] == "participant_joined"


@pytest.mark.parametrize(
    "case",
    ["unsigned", "wrong secret", "other key", "tampered body"],
)
def test_a_forged_webhook_is_refused(case):
    body = json.dumps({"event": "participant_joined"}).encode()
    header = {
        "unsigned": None,
        "wrong secret": _signed(body, secret="x" * 40),
        "other key": _signed(body, key="k2"),
        "tampered body": _signed(b"{}"),
    }[case]
    with pytest.raises(livekit.LiveKitError):
        livekit.verify_webhook(body, header)


def _row(**kw) -> OnlineClass:
    base = {
        "id": "c1",
        "title": "Fractions",
        "subject_name": "Maths",
        "class_name": "Class 3",
        "section_name": "A",
        "teacher_name": "Ms Rao",
        "class_date": date(2026, 9, 21),
        "start_time": dtime(9, 5),
        "end_time": dtime(9, 50),
        "notices": [],
    }
    base.update(kw)
    return OnlineClass(**base)


def test_what_families_are_told():
    row = _row()
    title, body, when = class_notices.wording("live", row)
    assert title == "Live now: Maths - Fractions" and "Class 3 A with Ms Rao" in body
    assert when == "now"
    title, _, when = class_notices.wording("reminder", row, minutes=15)
    assert title.startswith("Starts in 15 min") and when == "in 15 minutes"
    _, _, when = class_notices.wording("scheduled", row)
    assert when == "Mon 21 Sep, 9:05 AM"
    assert class_notices.wording("cancelled", row)[0] == "Cancelled: Maths - Fractions"


def test_links_go_to_each_portal():
    assert (
        class_notices.class_link("student", "c1") == "https://school.test/student/live-classes/c1"
    )
    assert class_notices.class_link("parent", "c1") == "https://school.test/parent/live-classes/c1"


def test_every_notice_has_a_template():
    assert set(class_notices.TEMPLATES) == {
        "scheduled",
        "rescheduled",
        "reminder",
        "live",
        "cancelled",
    }
