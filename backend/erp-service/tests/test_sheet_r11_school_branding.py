"""Principal sheet round 11, BUG-164: the school's logo reaches every portal.

GET /api/erp/school-branding hands any signed-in member of the school the logo
saved on Setup -> General - and nothing else from that document, which a student
or parent may not read (no ERP_READ). Called directly with a fake session.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import setup  # noqa: E402

SCHOOL = "0c516172-926e-4fcb-b20a-d2e9f054f017"


class _DB:
    def __init__(self, value):
        self.value = value
        self.stmt = None

    async def execute(self, stmt):
        self.stmt = stmt
        return NS(scalar_one_or_none=lambda: self.value)


def _call(value):
    db = _DB(value)
    out = asyncio.run(setup.get_school_branding(principal=NS(school_id=SCHOOL), db=db))
    return out, db


def test_the_logo_and_only_the_logo_is_handed_out():
    doc = {"logoUrl": "data:image/png;base64,AAA", "logoName": "dps.png", "gstin": "X"}
    out, db = _call(doc)
    assert out == {"logo_url": "data:image/png;base64,AAA", "logo_name": "dps.png"}
    sql = str(db.stmt)
    assert "school_settings.school_id" in sql and "school_settings.key" in sql


def test_no_logo_or_no_document_keeps_the_skolar_mark():
    assert _call(None)[0] == {"logo_url": None, "logo_name": None}
    assert _call({"schoolName": "Green Valley"})[0] == {"logo_url": None, "logo_name": None}
    assert _call({"logoUrl": "  ", "logoName": "x.png"})[0] == {"logo_url": None, "logo_name": None}


def test_any_member_may_ask_not_only_erp_readers():
    import inspect

    sig = inspect.signature(setup.get_school_branding)
    dep = sig.parameters["principal"].default
    assert getattr(dep, "dependency", None) is setup.current_principal
