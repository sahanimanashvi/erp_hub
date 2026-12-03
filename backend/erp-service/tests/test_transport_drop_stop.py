"""Principal BUG-353: a student's drop-off stop, kept beside the boarding stop."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.models import TransportAssignment  # noqa: E402
from app.schemas import TransportAssignCreate, TransportAssignmentOut  # noqa: E402
from app.transport_rules import check_boarding_stop  # noqa: E402

STOPS = [{"name": "Green Park"}, {"name": "MG Road"}]


def test_the_assignment_carries_a_drop_stop():
    assert "drop_stop_name" in TransportAssignment.__table__.columns
    body = TransportAssignCreate(student_id="s", route_id="r", stop_name="Green Park", drop_stop_name="mg road")
    assert body.drop_stop_name == "mg road"
    assert "drop_stop_name" in TransportAssignmentOut.model_fields


def test_the_drop_stop_is_matched_like_the_boarding_stop():
    assert check_boarding_stop(STOPS, "mg  ROAD") == "MG Road"
    assert check_boarding_stop(STOPS, None) is None  # where they board


def test_the_migration_is_after_0084():
    src = (_HERE.parents[1] / "alembic" / "versions" / "0085_transport_drop_stop.py").read_text()
    assert 'down_revision = "0084_student_record_attachments"' in src
    assert "ADD COLUMN IF NOT EXISTS drop_stop_name" in src
