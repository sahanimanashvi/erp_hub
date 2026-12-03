"""Sheet Pushkar BUG-168 (Hostel, Rooms & Beds): Add a room's Room type list.

A name set up in Hostel Setup as both AC and Non-AC (DPS School: Standard AC 4
beds, Standard Non-AC 5 beds) was offered twice under the bare name, both read
as the first one found (AC), and the room took that one's beds. The lists now
offer each by its own label, "Standard (AC)" / "Standard (Non-AC)", and take the
beds and fee from the one picked. The API's side is tested in
backend/erp-service/tests/test_sheet_pushkar_bug168_room_types.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
ROOMS = APP / "hostel" / "rooms" / "page.tsx"
REGS = APP / "hostel" / "registrations" / "page.tsx"
SETUP = APP / "setup" / "hostel" / "page.tsx"
LIB = WEB / "portals" / "principal" / "lib" / "hostel-room-types.ts"


def test_a_shared_name_is_told_apart_by_ac() -> None:
    lib = LIB.read_text(encoding="utf-8")
    assert "export function roomTypeChoices" in lib
    assert "`${t.name} (${t.ac})`" in lib


def test_rooms_and_beds_picks_the_type_by_its_label() -> None:
    src = ROOMS.read_text(encoding="utf-8")
    assert "roomTypes: roomTypeChoices(" in src
    # The beds come from the type picked, matched on its label, not the first of its name.
    assert "setup.roomTypes.find((x) => x.label === e.target.value)" in src
    assert "setup.roomTypes.map((t) => t.label)" in src
    assert "sameName(x.name, e.target.value)" not in src
    # Fees for a room are the variant it is, found by label (or beds, for a room saved before).
    assert "findRoomType(setup.roomTypes, pick.room.room_type, pick.room.beds)" in src


def test_registration_offers_the_same_labels() -> None:
    src = REGS.read_text(encoding="utf-8")
    assert "roomTypes: roomTypeChoices(" in src
    assert "<option key={t.label} value={t.label}>" in src


def test_setup_refuses_the_same_name_and_ac_twice() -> None:
    src = SETUP.read_text(encoding="utf-8")
    assert "taken.some((t) => roomTypeKey(t.type, t.ac) === roomTypeKey(type, ac))" in src
