"""HOS-005: Hostel Setup counts rooms, beds and residents from Rooms & Beds.

Its Rooms / Capacity / Occupied used to be the sums of numbers typed on each
block, so Setup and Rooms & Beds disagreed about the same hostel.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "setup" / "hostel" / "page.tsx"


def test_kpis_come_from_the_rooms_api() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "queryFn: api.hostelRooms" in source
    assert "const totalRooms = totals?.rooms ?? 0;" in source
    assert "const totalCapacity = totals?.beds ?? 0;" in source
    assert "blocks.reduce(" not in source


def test_the_block_form_no_longer_takes_typed_counts() -> None:
    source = PAGE.read_text(encoding="utf-8")
    form = source[source.index("function BlockModal"):source.index("function RoomTypeModal")]
    for label in ('label="Rooms"', 'label="Capacity"', 'label="Occupied"'):
        assert label not in form
