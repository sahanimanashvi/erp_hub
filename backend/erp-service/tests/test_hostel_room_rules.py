"""Principal BUG-260, BUG-261: a hostel room's block, number, floor and type
are real values, and its type is one Hostel Setup holds."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.hostel import RoomIn, check_room  # noqa: E402

TYPES = ["AC Double", "Dormitory"]


def _room(**kw) -> RoomIn:
    base = {"block": "Boys Block A", "room_no": "101", "floor": "1", "room_type": "AC Double", "beds": 2}
    base.update(kw)
    return RoomIn(**base)


@pytest.mark.parametrize("kw", [{}, {"floor": "G"}, {"floor": "-1"}, {"room_no": "A-12"}, {"room_type": "dormitory"}])
def test_real_rooms_save(kw):
    check_room(_room(**kw), room_types=TYPES)


@pytest.mark.parametrize("kw", [{"block": "@@"}, {"room_no": "#$%"}, {"floor": "abc"}, {"floor": "999"}, {"room_type": "Penthouse"}])
def test_garbage_is_refused(kw):
    with pytest.raises(AppError):
        check_room(_room(**kw), room_types=TYPES)


def test_a_typed_type_is_refused_even_before_setup_has_types():
    # Room type is a list from Hostel Setup, not free text (Principal BUG-260, re-test).
    with pytest.raises(AppError, match="no room types yet"):
        check_room(_room(room_type="Penthouse"), room_types=[])
    check_room(_room(room_type=""), room_types=[])  # no type, while Setup has none


def test_a_room_needs_a_type_once_setup_has_them():
    with pytest.raises(AppError, match="Choose the room type"):
        check_room(_room(room_type=""), room_types=TYPES)


def test_an_old_room_takes_a_bed_count_edit():
    stored = SimpleNamespace(block="@@", room_no="#$%", floor="abc", room_type="Penthouse")
    check_room(_room(block="@@", room_no="#$%", floor="abc", room_type="Penthouse", beds=3), stored=stored, room_types=TYPES)
