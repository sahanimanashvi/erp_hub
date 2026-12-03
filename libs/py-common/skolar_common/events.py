"""Phase 1 — the shared event backbone.

Canonical event envelope + a resilient fire-and-forget MQTT publisher, shared by
every service. This is the single source of truth for the cross-module event
contract that feeds the unified data layer (Student-360, early-warning, …).

Publishing is deliberately best-effort (QoS 0, errors swallowed): a broker hiccup
must NEVER break the request that produced the event. Durability (outbox / QoS 1)
is a later hardening step; getting every module to emit comes first.

Broker config is read from env: MQTT_BROKER_HOST, MQTT_BROKER_PORT, MQTT_USER,
MQTT_PASSWORD (the same vars every service already loads).
"""
from __future__ import annotations

import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field

log = logging.getLogger("skolar.events")


class EventType(str, Enum):
    """Every domain event the platform can emit — one canonical name each,
    grouped by the module that owns the signal. Add here first, then teach the
    owning module to publish it; consumers key off these exact strings."""

    # Attendance & Discipline
    ATTENDANCE_MARKED = "attendance.marked"
    BEHAVIOUR_LOGGED = "behaviour.logged"
    LEAVE_APPROVED = "leave.approved"
    # Academics & Learning
    EXAM_GRADED = "exam.graded"
    HOMEWORK_SUBMITTED = "homework.submitted"
    LESSON_COMPLETED = "lesson.completed"
    # Admissions & Certificates
    STUDENT_ENROLLED = "student.enrolled"
    STUDENT_UPDATED = "student.updated"
    # Finance & Fees
    FEE_PAID = "fee.paid"
    FEE_OVERDUE = "fee.overdue"
    # Flagship & AI (Tutor / LMS)
    TUTOR_SESSION_DONE = "tutor.session_done"
    WEAK_AREA_DETECTED = "weak_area.detected"
    QUIZ_GRADED = "quiz.graded"
    # Communication & Community
    ALERT_SENT = "alert.sent"
    # A human signed off on AI-drafted output before it reached a record (§11).
    AI_REPORT_APPROVED = "ai.report_approved"
    PTM_FEEDBACK = "ptm.feedback"


def _new_id() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class EventEnvelope(BaseModel):
    """The one shape every domain event on the bus takes. `school_id` is mandatory
    (tenant key); `student_id` is set whenever the event is about a learner."""

    id: str = Field(default_factory=_new_id)
    type: EventType
    school_id: str
    student_id: str | None = None
    subject_id: str | None = None
    actor_id: str | None = None
    ts: datetime = Field(default_factory=_now)
    payload: dict[str, Any] = Field(default_factory=dict)

    def topic(self) -> str:
        # Hierarchical so a consumer can subscribe narrowly (one school) or broadly.
        return f"events/{self.school_id}/{self.type.value}"

    @staticmethod
    def topic_filter(school_id: str = "+", type_glob: str = "#") -> str:
        """MQTT subscription filter, e.g. topic_filter() -> 'events/+/#' (all)."""
        return f"events/{school_id}/{type_glob}"


# ── Publisher (lazy, resilient singleton) ────────────────────────────────────
_lock = threading.Lock()
_client = None  # type: ignore[var-annotated]


def _broker_config() -> dict:
    # Settings first (loads .env), explicit env vars still win via pydantic.
    from .config import get_base_settings

    s = get_base_settings()
    return {
        "host": s.mqtt_broker_host,
        "port": s.mqtt_broker_port,
        "user": s.mqtt_user or None,
        "password": s.mqtt_password or None,
    }


def _get_client():
    """One background-looped client per process; reconnects on its own."""
    global _client
    if _client is not None:
        return _client
    with _lock:
        if _client is not None:
            return _client
        import paho.mqtt.client as mqtt  # imported lazily so non-emitting services need no broker

        cfg = _broker_config()
        c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"skolar-pub-{os.getpid()}")
        if cfg["user"]:
            c.username_pw_set(cfg["user"], cfg["password"])
        c.connect_async(cfg["host"], cfg["port"], keepalive=30)
        c.loop_start()  # background thread: connect + retry + flush publishes
        # Wait briefly (first-use only) so the first publish isn't dropped before
        # the async CONNACK lands. Bounded so a down broker never hangs a request.
        for _ in range(15):
            if c.is_connected():
                break
            time.sleep(0.1)
        _client = c
        log.info("event publisher client ready for %s:%s (connected=%s)",
                 cfg["host"], cfg["port"], c.is_connected())
        return c


def publish_event(env: EventEnvelope) -> bool:
    """Fire-and-forget publish onto the bus. Never raises — a broker problem must
    not break the caller. Returns True when the publish was accepted for delivery."""
    try:
        info = _get_client().publish(env.topic(), env.model_dump_json(), qos=0)
        return getattr(info, "rc", 1) == 0
    except Exception as e:  # noqa: BLE001 — emitting must never break the request path
        log.warning("event publish failed (%s): %s", env.type, e)
        return False
