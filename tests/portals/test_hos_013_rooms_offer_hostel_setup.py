"""HOS-013: Rooms & Beds offers what Hostel Setup holds.

Block, room type and meal plan were free text and the monthly fee an empty box,
so the setup lists and their fees had to be retyped and looked up by hand.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "hostel" / "rooms" / "page.tsx"


def _source() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_the_setup_lists_are_read() -> None:
    source = _source()
    for module in ("hostel-block", "hostel-room-type", "hostel-meal"):
        assert f'useModuleRecords<' in source and f'("{module}")' in source, module


def test_block_room_type_and_meal_plan_offer_the_setup_entries() -> None:
    source = _source()
    assert 'list="hostel-setup-blocks"' in source and '<datalist id="hostel-setup-blocks">' in source
    assert 'list="hostel-setup-room-types"' in source and '<datalist id="hostel-setup-room-types">' in source
    assert 'list="hostel-setup-meals"' in source and '<datalist id="hostel-setup-meals">' in source


def test_the_setup_fee_is_shown_and_can_be_changed() -> None:
    # Sheet round 9, BUG-133 replaced the "Use ₹X" offer: the room and mess
    # charges start from Hostel Setup, are shown added up, and stay editable.
    source = _source()
    allocate = source[source.index("function Allocate"):source.index("function ResidentPanel")]
    assert 'const roomAmt = roomCharge ?? (typeFee ? String(typeFee.fee) : "");' in allocate
    assert 'onChange={(e) => setRoomCharge(e.target.value)}' in allocate
    assert 'onChange={(e) => setMessCharge(e.target.value)}' in allocate
