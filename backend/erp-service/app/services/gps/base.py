"""What every GPS provider hands the ERP: a bus's newest position."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

# Most providers (Traccar among them) report speed in knots.
KNOTS_TO_KMPH = 1.852


@dataclass(frozen=True)
class Position:
    # The device's id as the route stores it (gps_device_id).
    unique_id: str
    lat: float
    lng: float
    speed_kmph: float | None
    heading_deg: int | None
    fixed_at: datetime
