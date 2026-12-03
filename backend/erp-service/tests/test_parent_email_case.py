"""Parent BUG-114 and BUG-119: emails on school records are kept lower-case."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.schemas import GuardianCreate  # noqa: E402


def test_a_guardian_email_is_stored_lower_case():
    g = GuardianCreate(first_name="Rohit", relation="father", email="  Rohitkumar@Gmail.com ")
    assert g.email == "rohitkumar@gmail.com"
