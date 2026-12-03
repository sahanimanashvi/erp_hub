"""An edit is checked on what it changes.

The rules added for the QA list (visitors, service requests, finance accounts,
heads and transfers, GST settings, payroll details, staff designations, exam
and homework dates, ledger opening balances) refuse a bad value when it is
entered. An office editing an old record must not be refused for a value it
did not touch and that was stored before the rule existed: one test per family
saves an edit that leaves the old value alone (accepted), then one that
changes it (checked).
"""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app import record_rules, setting_rules  # noqa: E402
from app.api.routes.exams import exam_dates_moved  # noqa: E402
from app.api.routes.homework import check_task_dates_on_edit  # noqa: E402
from app.api.routes.ledger import opening_changed  # noqa: E402
from app.api.routes.people import check_staff_edit  # noqa: E402
from app.school_clock import school_now  # noqa: E402

TODAY = school_now().date()
FUTURE = (TODAY + timedelta(days=30)).isoformat()


def _edit(module: str, stored: dict, **change) -> None:
    record_rules.check(module, {**stored, **change}, creating=False, same_day=[], before=stored)


def test_changed_fields_compare_values_not_spelling():
    assert record_rules.changed_fields({"a": 5000, "b": " x ", "c": None}, {"a": "5000.0", "b": "x", "c": ""}) == set()
    assert record_rules.changed_fields({"a": 1}, {"a": 2, "d": "new"}) == {"a", "d"}


def test_visitor_old_phone_and_date_do_not_block_an_out_time():
    stored = {"name": "Ravi", "phone": "12345", "visit_date": FUTURE, "in_time": "09:00", "id_type": "Ration card"}
    _edit("visitors", stored, out_time="10:00")
    _edit("visitors", stored, purpose="Fees")
    with pytest.raises(AppError):
        _edit("visitors", stored, phone="99")
    with pytest.raises(AppError):
        _edit("visitors", stored, out_time="08:00")  # before the in time: what the edit changed


def test_service_request_old_date_does_not_block_a_status_change():
    stored = {"title": "Projector", "requested_on": FUTURE, "status": "open"}
    _edit("service-requests", stored, status="closed")
    with pytest.raises(AppError):
        _edit("service-requests", stored, requested_on=(TODAY + timedelta(days=40)).isoformat())


def test_finance_account_head_and_transfer():
    acc = {"name": "x" * 90, "type": "Bank", "balance": -500, "enabled": True}
    _edit("fin-account", acc, enabled=False)
    _edit("fin-account", acc, balance="-500.00")  # the same amount, written another way
    with pytest.raises(AppError):
        _edit("fin-account", acc, balance=-1)
    with pytest.raises(AppError):
        _edit("fin-account", acc, name="y" * 90)
    head = {"name": "h" * 95, "type": "Income", "enabled": True}
    _edit("fin-head", head, enabled=False)
    with pytest.raises(AppError):
        _edit("fin-head", head, name="")
    tr = {"amount": 0, "from": "Cash", "to": "Bank", "remarks": ""}
    _edit("fin-transfer", tr, remarks="corrected")
    with pytest.raises(AppError):
        _edit("fin-transfer", tr, amount=-5)


def test_gst_settings_old_legal_name_does_not_block_a_rate_change():
    stored = {"enabled": True, "gstin": "29ABCDE1234F1Z5", "state_code": "29", "legal_name": "test", "rate": 18}
    setting_rules.check("gst_settings", {**stored, "rate": 12}, before=stored)
    with pytest.raises(AppError):
        setting_rules.check("gst_settings", {**stored, "legal_name": "dummy"}, before=stored)
    with pytest.raises(AppError):
        # Switching GST on checks everything.
        setting_rules.check("gst_settings", stored, before={**stored, "enabled": False})
    with pytest.raises(AppError):
        setting_rules.check("gst_settings", stored)


def test_staff_old_designation_does_not_block_a_phone_fix():
    row = SimpleNamespace(designation="3425567894")
    check_staff_edit({"designation": "3425567894", "phone": "9876543210"}, row)
    check_staff_edit({"phone": "9876543210"}, row)
    with pytest.raises(AppError):
        check_staff_edit({"designation": "12345"}, SimpleNamespace(designation="Teacher"))
    check_staff_edit({"designation": "teacher"}, SimpleNamespace(designation="Teacher"))


def test_exam_dates_are_checked_only_when_moved():
    row = SimpleNamespace(start_date=date(2025, 1, 10), end_date=date(2025, 1, 12))
    assert not exam_dates_moved({"name": "Unit 1", "start_date": row.start_date, "end_date": row.end_date}, row)
    assert exam_dates_moved({"end_date": date(2025, 1, 13)}, row)


def test_homework_old_dates_do_not_block_a_title_change():
    assigned, due = date(2025, 5, 10), date(2025, 5, 1)  # saved before the rule
    check_task_dates_on_edit({"title": "Ch 3", "assigned_date": assigned, "due_date": due}, assigned, due)
    with pytest.raises(AppError):
        check_task_dates_on_edit({"due_date": date(2025, 5, 2)}, assigned, due)


def test_ledger_opening_is_checked_only_when_it_changes():
    stored = SimpleNamespace(opening_debit=Decimal("50000.00"), opening_credit=Decimal("0"), opening_date=None)
    assert not opening_changed({"name": "Cash", "opening_debit": 50000, "opening_credit": 0, "opening_date": None}, stored)
    assert opening_changed({"opening_debit": 60000}, stored)
    assert opening_changed({"opening_date": date(2025, 4, 1)}, stored)
