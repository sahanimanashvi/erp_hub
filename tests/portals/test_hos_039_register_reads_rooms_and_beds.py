"""HOS-039: the Hostel register shows the rooms and residents in Rooms & Beds.

It was a separate list typed in by hand (the generic "hostel" records store), so
a room added in Rooms & Beds never appeared there and Occupied could be typed past
Capacity. It now reads /api/erp/hostel/rooms, the same as Rooms & Beds, and only
reads it; rows typed into the old list are still shown, read-only, not deleted.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "hostel" / "page.tsx"


def test_the_register_reads_rooms_and_beds() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'queryKey: ["hostel", "rooms"], queryFn: api.hostelRooms' in source
    assert "r.bed_list" in source
    assert "t?.occupied" in source


def test_the_register_is_no_longer_its_own_typed_list() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "RecordsModule" not in source
    assert 'module="hostel"' not in source
    # Read-only: nothing on the page writes the old list.
    for write in (".create(", ".update(", ".remove(", ".bulkRemove("):
        assert write not in source


def test_the_old_typed_rows_are_still_shown() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'useModuleRecords<OldRow>("hostel")' in source
    assert "Typed into the old register" in source
    assert 'href="/hostel/rooms"' in source
