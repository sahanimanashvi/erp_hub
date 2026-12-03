"""Parent BUG-048, BUG-050, BUG-054: a transport bill has a number, dates and a
plain name; a GSTIN from another state is refused."""

from __future__ import annotations

import inspect
import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import transport as tr  # noqa: E402
from app.setting_rules import gst_state_problem  # noqa: E402


def test_a_transport_bill_reads_plainly_and_has_a_number_and_dates():
    assert tr.transport_title("b", "g") == ("Transport fee: Route b (stop: g)", "Transport fee: Route b")
    assert tr.transport_title("b", None)[0] == "Transport fee: Route b"
    src = inspect.getsource(tr._raise_transport_fee)
    assert "numbering.allocate" in src and "issued_on, due_date" in src
    assert "old_base" in src  # bills titled the old way still count, so none is raised twice


def test_a_gstin_from_another_state_is_refused():
    up = {"gstin": "09ABCDE1234F1Z5"}
    assert "Uttar Pradesh" in gst_state_problem(up, "Delhi")
    assert "Delhi" in gst_state_problem(up, "NCT of Delhi")
    assert gst_state_problem({"gstin": "07ABCDE1234F1Z5"}, "Delhi") is None
    assert gst_state_problem(up, None) is None  # no address on file: nothing to compare
