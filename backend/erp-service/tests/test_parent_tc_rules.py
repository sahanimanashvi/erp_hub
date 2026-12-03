"""Parent BUG-110 to BUG-112: a TC is for a child who has left, says why, and
prints the leaving facts and the section's class teacher."""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import date
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import doc_defaults, doc_issue  # noqa: E402
from app.api.routes import certificates as certs  # noqa: E402
from app.schemas import CertificateTransfer  # noqa: E402


def test_a_tc_needs_a_child_who_has_left_and_a_reason():
    why = CertificateTransfer(reason="Family moving to Pune")
    assert "still studying" in certs.leaving_problem("transfer", "active", why)
    assert "reason" in certs.leaving_problem("transfer", "transferred", None)
    assert certs.leaving_problem("transfer", "transferred", why) is None
    assert certs.leaving_problem("bonafide", "active", None) is None


class _Res:
    def __init__(self, v):
        self.v = v

    def scalar(self):
        return self.v


class _DB:
    def __init__(self, *vals):
        self.vals = list(vals)

    async def execute(self, *_a, **_k):
        return _Res(self.vals.pop(0))


def test_the_leaving_facts():
    facts = asyncio.run(certs.transfer_facts(_DB(date(2026, 11, 14), "Class 2", 0), "s", CertificateTransfer(reason="Moving")))
    assert facts == {"last_date": "14 Nov 2026", "reason": "Moving", "conduct": "Good",
                     "dues_cleared": "Yes", "last_class_passed": "Class 2", "qualified": ""}
    owed = asyncio.run(certs.transfer_facts(_DB(None, None, 500), "s", CertificateTransfer(reason="Moving")))
    assert owed["dues_cleared"].startswith("No") and owed["last_date"] == ""


def test_the_class_teacher_comes_from_the_section():
    assert "class_teacher_id" in doc_issue._STUDENT_SQL
    assert "student.class_teacher" in doc_defaults.SIGNATURES
    assert "transfer.last_class_passed" in doc_defaults._BODY["transfer"]
