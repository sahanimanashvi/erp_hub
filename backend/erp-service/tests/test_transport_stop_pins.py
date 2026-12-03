"""TRN-058 — saving a route's stop list must not wipe the stops' map positions.

Where a stop sits on the map is placed in one place (the GPS step, or Tracking's
"Save stop locations") and shown on none of the screens that edit a route's stop
*list*. Assign Stoppage To Route read the list, let a clerk reorder it and wrote
it back with every stop stripped of its coordinates — so picking a route,
changing nothing and pressing Save silently cleared every pin, and the route's
bus-near alerts and "stops away" stopped working until someone noticed.

The route's PATCH now keeps a pin unless the caller actually said otherwise, so
no client can lose one by not knowing about it. No database: the helper is pure.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.transport import _stops_keeping_pins  # noqa: E402
from app.schemas import TransportRouteUpdate  # noqa: E402

# The route as QA left it: three stops, two of them placed on the map.
PLACED = [
    {"name": "QA Stop B", "time": "07:50", "lat": 12.97, "lng": 77.59},
    {"name": "QA Stop C", "time": "07:50", "lat": None, "lng": None},
    {"name": "QA School Gate", "time": "08:20", "lat": 12.93, "lng": 77.62},
]


def _sent(body: dict) -> list:
    """The stops as a client sent them, with `model_fields_set` intact."""
    return TransportRouteUpdate.model_validate(body).stops or []


def test_trn_058_saving_the_list_unchanged_keeps_every_pin():
    """The case: pick the route, change nothing, Save. It read 0 of 3 after."""
    out = _stops_keeping_pins(PLACED, _sent({"stops": [
        {"name": "QA Stop B", "time": "07:50"},
        {"name": "QA Stop C", "time": "07:50"},
        {"name": "QA School Gate", "time": "08:20"},
    ]}))
    assert [(s["lat"], s["lng"]) for s in out] == [(12.97, 77.59), (None, None), (12.93, 77.62)]
    # And the list itself is still the one that was sent.
    assert [s["name"] for s in out] == ["QA Stop B", "QA Stop C", "QA School Gate"]
    assert [s["time"] for s in out] == ["07:50", "07:50", "08:20"]


def test_trn_058_a_pin_follows_its_own_stop_when_the_order_changes():
    """Reordering is the whole point of that screen; a pin belongs to its stop,
    not to the position it happened to be in."""
    out = _stops_keeping_pins(PLACED, _sent({"stops": [
        {"name": "QA School Gate", "time": "08:20"},
        {"name": "QA Stop B", "time": "07:50"},
    ]}))
    assert [(s["name"], s["lat"]) for s in out] == [("QA School Gate", 12.93), ("QA Stop B", 12.97)]


def test_trn_058_a_caller_that_sends_a_position_still_sets_it():
    """The GPS step and Tracking place pins by sending them. Keeping the old one
    would make a stop impossible to move."""
    out = _stops_keeping_pins(PLACED, _sent({"stops": [
        {"name": "QA Stop B", "lat": 13.01, "lng": 77.55},
    ]}))
    assert (out[0]["lat"], out[0]["lng"]) == (13.01, 77.55)


def test_trn_058_an_explicit_null_still_clears_it():
    """Taking a stop off the map is sending null — distinct from not mentioning
    it, which is why `model_fields_set` decides and not the value."""
    out = _stops_keeping_pins(PLACED, _sent({"stops": [
        {"name": "QA Stop B", "lat": None, "lng": None},
    ]}))
    assert (out[0]["lat"], out[0]["lng"]) == (None, None)


def test_trn_058_a_stop_new_to_the_route_simply_has_none():
    out = _stops_keeping_pins(PLACED, _sent({"stops": [{"name": "QA Stop Z", "time": "07:10"}]}))
    assert out == [{"name": "QA Stop Z", "time": "07:10", "lat": None, "lng": None}]


def test_trn_058_a_route_with_no_stops_stored_yet_is_not_a_crash():
    out = _stops_keeping_pins(None, _sent({"stops": [{"name": "QA Stop B"}]}))
    assert out[0]["name"] == "QA Stop B"
    assert out[0]["lat"] is None
