"""Sheet Pushkar BUG-168 (Hostel, Rooms & Beds): Add a room's Room type list.

DPS School set up Standard and Premium each twice, as AC and as Non-AC, with
their own beds and fee. Picked by the bare name, the list showed "Standard" twice,
both described as the AC one, and the room took the AC one's beds: a Non-AC room
could not be added. A name held twice is now two types, "Standard (AC)" and
"Standard (Non-AC)"; the API checks a room against those names, and Hostel Setup
refuses the same name with the same AC twice.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app import record_rules  # noqa: E402
from app.api.routes.hostel import RoomIn, check_room  # noqa: E402
from app.hostel_flow import room_type_labels  # noqa: E402

# DPS School's Hostel Setup on UAT, newest first (as the records API lists them).
DPS = [
    {"ac": "AC", "fee": 10000, "beds": 2, "type": "Premium", "status": "Active"},
    {"ac": "Non-AC", "fee": 8000, "beds": 2, "type": "Premium", "status": "Active"},
    {"ac": "AC", "fee": 7000, "beds": 4, "type": "Standard", "status": "Active"},
    {"ac": "Non-AC", "fee": 5000, "beds": 5, "type": "Standard", "status": "Active"},
]


def test_a_name_set_up_as_ac_and_non_ac_is_two_types() -> None:
    assert room_type_labels(DPS) == ["Premium (AC)", "Premium (Non-AC)", "Standard (AC)", "Standard (Non-AC)"]


def test_a_name_set_up_once_keeps_its_name() -> None:
    # Green Valley's types, and the rooms already saved under them, are unchanged.
    rows = [{"ac": "Non-AC", "type": "Triple Sharing", "beds": 3}, {"ac": "Non-AC", "type": "Twin Sharing", "beds": 2}]
    assert room_type_labels(rows) == ["Triple Sharing", "Twin Sharing"]


def test_an_inactive_twin_does_not_rename_the_active_one() -> None:
    rows = [{"ac": "AC", "type": "Standard", "status": "Inactive"}, {"ac": "Non-AC", "type": " standard "}]
    assert room_type_labels(rows) == ["standard"]


def _room(rtype: str) -> RoomIn:
    return RoomIn(block="Block A", room_no="3", floor="1", room_type=rtype, beds=5)


def test_a_room_takes_the_ac_or_non_ac_type_and_not_the_bare_name() -> None:
    types = room_type_labels(DPS)
    check_room(_room("Standard (Non-AC)"), room_types=types)
    check_room(_room("standard (ac)"), room_types=types)
    with pytest.raises(AppError, match="Standard \\(Non-AC\\)"):
        check_room(_room("Standard"), room_types=types)


def test_setup_refuses_the_same_name_and_ac_twice() -> None:
    others = [{"type": "Standard", "ac": "AC"}]
    record_rules.check_against_others("hostel-room-type", {"type": "Standard", "ac": "Non-AC"}, others, changed=None)
    with pytest.raises(AppError, match="(?i)already a standard room type with the same AC"):
        record_rules.check_against_others("hostel-room-type", {"type": " standard ", "ac": "AC"}, others, changed=None)
