"""Principal BUG-260 (re-test failed): Rooms & Beds' room type was free text.

The first fix turned the box into a list but kept "No type" as a choice and the
API took any typed type while Hostel Setup had none, so a type could still be
made up. A room now needs a room type from Hostel Setup: the form says where to
add them when there are none and will not save without one, and erp-service
refuses a type Setup does not hold (even before Setup has any), a missing type
once it has some, and a block Setup does not list. Hostel Setup's own Room Type
and Block forms take real names.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
ROOMS = (WEB / "app" / "(principal)" / "app" / "(app)" / "hostel" / "rooms" / "page.tsx").read_text()
SETUP = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "hostel" / "page.tsx").read_text()
API = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "hostel.py").read_text()
FORM = ROOMS[ROOMS.index("function RoomForm("):ROOMS.index("function Allocate(")]


def test_the_room_type_is_picked_from_setup_and_required():
    assert '<option value="">No type</option>' not in FORM
    assert 'setup.roomTypes.length === 0 ? "Add the hostel\'s room types in Hostel Setup first, then pick one here."' in FORM
    assert ': !rtype ? "Choose the room type, from Hostel Setup."' in FORM
    assert ": typeProblem ? typeProblem" in FORM
    assert 'href="/setup/hostel"' in FORM
    # No free-text box for it.
    assert "<select value={f.room_type ?? \"\"} onChange={setType}" in FORM


def test_the_api_refuses_a_type_setup_does_not_hold():
    fn = API[API.index("def check_room("):API.index("async def _blocks(")]
    assert "Hostel Setup has no room types yet" in fn
    assert "Choose the room type, one of" in fn
    assert "is not a block in Hostel Setup" in fn
    assert "blocks=await _blocks(db)" in API


def test_hostel_setup_names_are_real():
    assert 'nameProblem(type, "Room type", 40)' in SETUP
    assert 'nameProblem(name, "Block name", 60)' in SETUP
