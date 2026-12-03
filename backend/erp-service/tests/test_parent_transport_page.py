"""Parent BUG-079 to BUG-093: the one Transport page has the drop-off stop and
knows whether the school sends bus-near-stop alerts."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import people  # noqa: E402
from app.schemas import ChildBusTracking, ChildTransportOut  # noqa: E402


def test_the_plan_carries_the_drop_off_stop():
    assert "drop_stop_name" in ChildTransportOut.model_fields


def test_the_tracker_says_whether_alerts_are_on(monkeypatch):
    route = dict(route_id="r", route_name="b", vehicle_no=None, driver_name=None, driver_phone=None, is_active=True,
                 stops=[], students=2, status="no_signal", minutes_since_ping=None, last=None)
    row = ChildBusTracking(student_id="s", route=route)

    async def owned(*_a, **_k):
        return NS(id=uuid.uuid4(), section_id=None)

    async def buses(*_a, **_k):
        return [row]

    async def rule(_db):
        return {"enabled": True}

    monkeypatch.setattr(people, "_owned_child", owned)
    monkeypatch.setattr(people, "bus_for_students", buses)
    monkeypatch.setattr(people, "transport_alert_rule", rule)
    out = asyncio.run(people.child_bus("c", principal=NS(user_id=uuid.uuid4()), db=None))
    assert out.alerts_on is True


def test_the_vehicle_carries_its_attendant():
    """Parent BUG-083: name and 10-digit mobile, checked when given; shown to parents."""
    import pytest
    from skolar_common.exceptions import AppError

    from app.api.routes.transport import _present
    from app.record_rules import check

    bus = {"name": "Bus 1", "number": "KA01AB1234", "seats": 40, "model": "N/A", "gpsId": "N/A", "enabled": True}
    check("transport-vehicle", {**bus, "attendantName": "Sunita Devi", "attendantPhone": "9876543210"}, creating=True)
    check("transport-vehicle", {**bus, "attendantName": "N/A", "attendantPhone": "N/A"}, creating=True)
    with pytest.raises(AppError):
        check("transport-vehicle", {**bus, "attendantPhone": "12345"}, creating=True)
    assert "attendant_name" in ChildTransportOut.model_fields
    assert _present("N/A") is None and _present(" Sunita ") == "Sunita"
