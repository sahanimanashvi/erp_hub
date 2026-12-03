"""Phase 2 (materialise) — the feature-store consumer.

A standalone long-running process that subscribes to the whole event bus
(`events/+/#`) and folds every event into the `student_profiles` store. Run it
alongside the services:

    python -m app.consumer

so the Student-360 read (`GET /api/analytics/students/{id}/profile`) is served
from the materialised table instead of an HTTP fan-out.
"""
from __future__ import annotations

import logging

import paho.mqtt.client as mqtt

from skolar_common.events import EventEnvelope, _broker_config
from app.store import apply_event, init_db, record_event

log = logging.getLogger("skolar.consumer")


def _on_connect(client, _userdata, _flags, _rc, _props=None):
    client.subscribe(EventEnvelope.topic_filter())  # events/+/#
    log.info("feature-store consumer subscribed to %s", EventEnvelope.topic_filter())


def _on_message(_client, _userdata, msg):
    try:
        env = EventEnvelope.model_validate_json(msg.payload)
    except Exception as e:  # noqa: BLE001 — a bad message must not kill the consumer
        log.warning("dropped bad event on %s: %s", msg.topic, e)
        return

    # Audit first, then project. Recorded even when the projection ignores this
    # event, so the trail of who-changed-what is not limited to the signals the
    # current risk model happens to read.
    try:
        record_event(env)
    except Exception as e:  # noqa: BLE001
        log.warning("failed to audit event %s: %s", env.id, e)

    try:
        apply_event(env)
    except Exception as e:  # noqa: BLE001
        log.warning("failed to fold event %s: %s", env.id, e)


def make_client() -> "mqtt.Client":
    cfg = _broker_config()
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="skolar-feature-consumer")
    if cfg["user"]:
        c.username_pw_set(cfg["user"], cfg["password"])
    c.on_connect = _on_connect
    c.on_message = _on_message
    c.connect(cfg["host"], cfg["port"], keepalive=30)
    return c


def run() -> None:
    logging.basicConfig(level=logging.INFO)
    init_db()
    log.info("feature-store consumer starting (table ready)")
    make_client().loop_forever()  # blocks; auto-reconnects


if __name__ == "__main__":
    run()
