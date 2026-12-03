"""Invoice generation bills each fee once per student per session.

Finance flow test 2026-12-02 (session 2026-27, April to March):
- generating December, then the full session, billed December's tuition again;
- billing the annual fee as period "2026-04", then generating "2026-04" for every
  component, billed the annual fee again (labels "2026-04" and "April 2026");
- a school whose first run was December never billed its one-time fees at all.
"""

from __future__ import annotations

import os
import sys
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.fee_config import (  # noqa: E402
    _charge_description,
    charges_for,
    occurrence_key,
    unbilled,
)
from app.fee_engine import build_bill  # noqa: E402

START, END = date(2026, 4, 1), date(2027, 3, 31)
TUI, ANN = uuid.uuid4(), uuid.uuid4()
TUI_S, ANN_S = NS(id=uuid.uuid4(), component_id=TUI, frequency="MONTHLY", amount=Decimal("2500"), due_day=10), \
    NS(id=uuid.uuid4(), component_id=ANN, frequency="ONE_TIME", amount=Decimal("5000"), due_day=None)
COMPONENTS = {TUI: NS(name="Tuition Fee", taxable=False, tax_rate=Decimal("0")),
              ANN: NS(name="Annual Charges", taxable=False, tax_rate=Decimal("0"))}
FREQ = {str(TUI_S.id): "MONTHLY", str(ANN_S.id): "ONE_TIME"}


def _charges(period, structures=(TUI_S, ANN_S)):
    return charges_for(list(structures), components=COMPONENTS, installments={},
                       session_start=START, session_end=END, period=period)


def _billed(charges) -> set:
    """What the invoice lines written for these charges look like afterwards."""
    bill = build_bill(charges)
    return {occurrence_key(line.structure_id, FREQ[line.structure_id], line.due_date, line.description)
            for line in bill.lines}


def test_one_time_fee_is_offered_in_a_later_month():
    charges, label = _charges("2026-12")
    assert label == "December 2026"
    assert sorted(c.component_name for c in charges) == ["Annual Charges", "Tuition Fee"]
    annual = next(c for c in charges if c.component_name == "Annual Charges")
    assert annual.due_date == date(2026, 12, 1)


def test_one_time_fee_stays_in_its_own_month_and_out_of_other_sessions():
    april, _ = _charges("2026-04")
    assert next(c for c in april if c.frequency == "ONE_TIME").due_date == START
    before, _ = _charges("2026-03")
    assert before == []


def test_one_time_fee_is_not_billed_again_in_a_later_month():
    billed = _billed(_charges("2026-12")[0])
    jan, _ = _charges("2027-01")
    assert [c.component_name for c in unbilled(jan, billed)] == ["Tuition Fee"]


def test_full_session_after_a_monthly_bill_skips_that_month():
    billed = _billed(_charges("2026-12")[0])
    full, label = _charges(None)
    left = unbilled(full, billed)
    assert label == "Full session"
    assert len(left) == len(full) - 2  # December tuition and the annual fee
    assert sum(c.amount for c in left) == Decimal("2500") * 11


def test_annual_billed_as_2026_04_is_not_billed_again_as_april_2026():
    billed = _billed(_charges("2026-04", structures=(ANN_S,))[0])
    april, label = _charges("2026-04")
    assert label == "April 2026"
    assert [c.component_name for c in unbilled(april, billed)] == ["Tuition Fee"]


def test_bill_lines_carry_their_structure():
    bill = build_bill(_charges("2026-12")[0])
    assert {line.structure_id for line in bill.lines} == {str(TUI_S.id), str(ANN_S.id)}
    assert all(_charge_description(c) for c in _charges("2026-12")[0])
