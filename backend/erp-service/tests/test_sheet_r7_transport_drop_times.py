"""Principal BUG-353 / TEST 2 BUG-036 (round 7): drop-off times for the way home.

A route's stops had one time, the morning pickup. The school now sets a second
one per stop, ``drop_time``: when the bus drops children there on the school to
home run. It lives in the route's ``stops`` JSONB beside ``time`` (no
migration), is HH:MM when given, survives screens that write the stop list
without knowing about it, and a drop-off that is not after the school day ends
is saved with a warning rather than refused.
"""

from __future__ import annotations

import asyncio
import os
from datetime import time

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.exceptions import ValidationError  # noqa: E402

from app.api.routes import transport as routes  # noqa: E402
from app.api.routes.transport import _stops_keeping_pins  # noqa: E402
from app.school_hours import SchoolHours  # noqa: E402
from app.schemas import TransportRouteCreate, TransportRouteOut, TransportRouteUpdate, TransportStop  # noqa: E402
from app.transport_rules import check_route, check_stops, drop_time_warnings  # noqa: E402

STORED = [
    {"name": "Green Park", "time": "07:30", "drop_time": "15:20", "lat": 12.9, "lng": 77.6},
    {"name": "MG Road", "time": "07:45", "drop_time": "15:05", "lat": None, "lng": None},
]


def _sent(stops: list[dict]) -> list[TransportStop]:
    return TransportRouteUpdate.model_validate({"stops": stops}).stops or []


# ---- the API takes it and gives it back ------------------------------------

def test_a_stop_takes_a_drop_time_and_the_route_returns_it():
    body = TransportRouteCreate.model_validate({"name": "Route North", "stops": [{"name": "Green Park", "time": "07:30", "drop_time": "15:20"}]})
    assert body.stops[0].drop_time == "15:20"
    assert body.model_dump()["stops"][0]["drop_time"] == "15:20"
    # Optional: a stop without one is still a stop.
    assert TransportStop(name="MG Road").drop_time is None
    out = TransportRouteOut.model_validate({"id": "r", "name": "Route North", "fare": 0, "is_active": True, "stops": STORED})
    assert out.stops[0]["drop_time"] == "15:20"
    assert out.warnings == []


# ---- HH:MM ----------------------------------------------------------------

@pytest.mark.parametrize("bad", ["3pm", "15.10", "25:00", "15:60", "1510", "15:10:00"])
def test_a_drop_time_that_is_not_hh_mm_is_refused(bad):
    with pytest.raises(ValidationError, match="drop-off time at Green Park"):
        check_stops([{"name": "Green Park", "time": "07:30", "drop_time": bad}])


def test_a_good_or_blank_drop_time_is_taken():
    check_stops([
        {"name": "Green Park", "time": "07:30", "drop_time": "15:20"},
        {"name": "MG Road", "time": "07:45", "drop_time": None},
        {"name": "Lake View", "time": "07:55", "drop_time": ""},
    ])


def test_a_bad_drop_time_on_a_stop_already_stored_is_still_refused():
    """A stop the edit leaves alone is not re-judged on its name or pickup time,
    but the drop-off time is checked on every save: it is the new field."""
    stored = [{"name": "Green Park", "time": "07:30"}, {"name": "MG Road", "time": "07:45"}]
    with pytest.raises(ValidationError, match="drop-off time at MG Road"):
        check_route({"stops": [{"name": "Green Park", "time": "07:30"}, {"name": "MG Road", "time": "07:45", "drop_time": "7pm"}]},
                    stored=type("R", (), {"stops": stored})())


def test_drop_times_do_not_have_to_follow_the_morning_order():
    """The way home often runs the stops the other way round, so the drop-off
    times are not held to the order the morning times are."""
    check_stops([
        {"name": "Green Park", "time": "07:30", "drop_time": "15:20"},
        {"name": "MG Road", "time": "07:45", "drop_time": "15:05"},
    ])


# ---- kept by screens that do not know about it ------------------------------

def test_a_stop_list_written_without_drop_times_keeps_them():
    """Tracking's map and the GPS step write the list as name, time, lat, lng."""
    out = _stops_keeping_pins(STORED, _sent([
        {"name": "MG Road", "time": "07:45", "lat": None, "lng": None},
        {"name": "Green Park", "time": "07:30", "lat": 12.9, "lng": 77.6},
    ]))
    assert [(s["name"], s["drop_time"]) for s in out] == [("MG Road", "15:05"), ("Green Park", "15:20")]


def test_a_drop_time_sent_is_set_and_an_explicit_null_clears_it():
    out = _stops_keeping_pins(STORED, _sent([
        {"name": "Green Park", "drop_time": "15:40"},
        {"name": "MG Road", "drop_time": None},
    ]))
    assert [s["drop_time"] for s in out] == ["15:40", None]


def test_a_new_stop_has_no_drop_time():
    out = _stops_keeping_pins(STORED, _sent([{"name": "Lake View", "time": "07:55"}]))
    assert out[0].get("drop_time") is None


# ---- before school ends: warned, not refused --------------------------------

def test_a_drop_off_not_after_school_ends_is_warned_about():
    stops = [
        {"name": "Green Park", "drop_time": "14:30"},  # the moment school ends
        {"name": "MG Road", "drop_time": "07:30"},     # a morning time typed in
        {"name": "Lake View", "drop_time": "15:10"},   # fine
        {"name": "Hill Top"},                          # no drop-off time
    ]
    out = drop_time_warnings(stops, time(14, 30), "2:30 PM")
    assert len(out) == 2
    assert out[0].startswith("The drop-off time at Green Park (14:30) is not after school ends at 2:30 PM.")
    assert "MG Road (07:30)" in out[1]


def test_no_warning_when_every_drop_off_is_after_school():
    assert drop_time_warnings([{"name": "Green Park", "drop_time": "15:10"}], time(14, 30), "2:30 PM") == []
    assert drop_time_warnings([], time(14, 30), "2:30 PM") == []


def test_the_warning_says_where_to_set_school_hours_when_none_are():
    out = drop_time_warnings([{"name": "Green Park", "drop_time": "13:00"}], time(14, 30), "2:30 PM", default_day=True)
    assert "Default Class Timing" in out[-1] and "School Profile" in out[-1]


def test_the_route_save_reads_the_school_hours_only_when_there_are_drop_times(monkeypatch):
    calls = []

    async def fake_hours(db):
        calls.append(db)
        return SchoolHours(time(8, 0), time(15, 0), "profile")

    monkeypatch.setattr(routes, "school_hours", fake_hours)
    assert asyncio.run(routes._drop_warnings("db", [{"name": "Green Park", "time": "07:30"}])) == []
    assert calls == []
    out = asyncio.run(routes._drop_warnings("db", [{"name": "Green Park", "drop_time": "14:45"}]))
    assert calls == ["db"]
    assert out == ["The drop-off time at Green Park (14:45) is not after school ends at 3:00 PM. "
                   "Check it is when the bus drops children on the way home."]


def test_create_and_update_say_the_warnings_before_they_commit():
    import inspect

    for fn in (routes.create_route, routes.update_route):
        src = inspect.getsource(fn)
        assert "_drop_warnings(db" in src and '"warnings": warnings' in src
        # Read before the commit: the tenant session is not queried after it.
        assert src.index("_drop_warnings(db") < src.index("await db.commit()")
