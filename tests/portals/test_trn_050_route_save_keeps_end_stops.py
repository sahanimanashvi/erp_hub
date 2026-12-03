"""TRN-050: editing a route must not throw away its end stops' times and pins.

A route IS its stops, and Manage Transport Route shows only the two ends of that
list, as the "Route From" / "Route To" text boxes. The pickup time and the map
position each stop carries are set elsewhere - Assign Stoppage To Route, and
Tracking's "Save stop locations" - and neither is shown on this screen.

It nevertheless rebuilt both ends from scratch on every save:

    const middle = (existing?.stops ?? []).slice(1, -1);
    const stops = [{ name: f.from.trim(), time: null }, ...middle, { name: f.to.trim(), time: null }];

The middle stops were carried over whole, so they kept everything; the first and
last were replaced by a bare name with `time: null`. Changing only the monthly
fare - or opening the pencil and saving with nothing altered at all - therefore
wiped two of the three pickup times, under the toast "Route updated ✓".

QA Route North fell from three timed, placed stops to one, and bus-near alerts
to the parents of children on the end stops stopped working, silently.

The map-pin half of this is now also held server-side, by _stops_keeping_pins in
erp-service's transport routes (TRN-058, #296): a stop sent with no lat/lng keeps
the ones it had. `time: null` is sent *explicitly*, though, so the server applies
it as a deliberate clear - which is why the times went and the pins stayed, and
why the fix belongs here, in the caller that should not have sent it.

These tests read the source: the defect is in how the request body is built, and
there is no JS test runner in this frontend (CI is typecheck + build).
"""

from __future__ import annotations

import pathlib
import re

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "transport"
    / "route"
    / "page.tsx"
)


def _save_body() -> str:
    """The one mutation that writes a route, up to the request it sends."""
    source = PAGE.read_text()
    start = source.index("const save = useMutation(")
    return source[start : source.index("const removeMany", start)]


def test_a_saved_route_does_not_rebuild_its_end_stops_from_the_text_boxes() -> None:
    """The exact shape that lost the data: a bare name plus a null time."""
    block = _save_body()
    for end in ("f.from.trim()", "f.to.trim()"):
        assert f"{{ name: {end}, time: null }}" not in block, (
            f"the route save still rebuilds an end stop as {{ name: {end}, time: null }}, "
            "which clears that stop's pickup time and map pin"
        )


def test_an_unchanged_end_stop_is_carried_over_whole() -> None:
    """Keeping the existing row is the only way its time and pin survive."""
    block = _save_body()
    assert re.search(r"stop\s*&&\s*stop\.name\s*===\s*name\s*\?\s*stop\s*:", block), (
        "the route save no longer reuses the existing stop when its name is unchanged, "
        "so a save with nothing altered can still clear the end stops"
    )
    # The ends must be drawn from the stops the route already has, not invented.
    assert "was[0]" in block and "was[was.length - 1]" in block, (
        "the route save no longer reads the route's own first and last stop"
    )


def test_the_middle_stops_are_still_left_alone() -> None:
    """The half that was always right: Assign Stoppage owns the interior."""
    block = _save_body()
    assert "slice(1, -1)" in block, (
        "the route save no longer preserves the intermediate stops"
    )


def test_a_renamed_end_stop_is_a_different_place() -> None:
    """Renaming From/To must NOT drag the old pin onto the new stop.

    A kept pin would put bus-near alerts at the place the route no longer calls
    at, so the name check above has to be an equality test, not a positional one.
    """
    block = _save_body()
    assert "{ name, time: null }" in block, (
        "a renamed end stop must become a fresh stop, with no inherited time or pin"
    )
