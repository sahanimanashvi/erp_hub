"""Principal BUG-323, BUG-324, BUG-346 (re-test): what erp-service holds for
Setup > Print Header / Footer, Notification Templates and Members & Access."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ValidationError  # noqa: E402

from app import setting_rules  # noqa: E402
from app.setting_rules import (  # noqa: E402
    PRINT_FOOTER_MAX,
    glued_variable,
    member_departments_problem,
    print_problem,
    template_problem,
    templates_problem,
)

DOC = {"enabled": True,
       "header": {"showLogo": True, "logoLabel": "GV", "showName": True},
       "footer": {"footerText": "Computer generated."},
       "page": {"margins": {"top": 15, "bottom": 15, "left": 15, "right": 15}}}


def _footer(text: str) -> dict:
    return {**DOC, "footer": {**DOC["footer"], "footerText": text}}


# ---- BUG-323 -------------------------------------------------------------------------

def test_the_footer_is_at_most_120_characters():
    assert PRINT_FOOTER_MAX == 120
    assert print_problem(_footer("x" * 120)) is None
    assert print_problem(_footer("x" * 121)) == "The footer text can be at most 120 characters."
    assert print_problem(_footer("x" * 400))


def test_an_old_long_footer_does_not_block_other_changes_but_cannot_be_rewritten_long():
    old = _footer("x" * 400)
    other = {**old, "header": {**old["header"], "lineColor": "#ff0000"}}
    assert print_problem(other, before=old) is None
    assert print_problem(_footer("y" * 300), before=old)
    assert print_problem(_footer("Shortened."), before=old) is None


# ---- BUG-324 -------------------------------------------------------------------------

@pytest.mark.parametrize("text, glued", [
    ("Ple{school_name}ase pay", "e{school_name}a"),
    ("Dear{student_name}", "r{student_name}"),
    ("{amount_due}is due", "{amount_due}i"),
    ("कृपया पे{school_name} करें", "े{school_name}"),
    ("Due 10{due_date}", "0{due_date}"),
])
def test_a_variable_inside_a_word_is_refused(text, glued):
    assert glued_variable(text) == glued
    assert template_problem(text) == f"{glued}: a variable sits inside a word. Put a space around it."


@pytest.mark.parametrize("text", [
    "{amount_due} is outstanding for {student_name} on '{invoice_title}'.",
    "{student_name}'s fee of ₹{amount_due} is due.",
    "Please {school_name} pay",
    "कृपया {school_name} को भुगतान करें",
])
def test_a_spaced_variable_is_fine(text):
    assert template_problem(text) is None


def test_the_broken_fee_reminder_can_be_mended_and_saved():
    broken = {"events": [{"key": "fee_due_reminder", "name": "Fee Due Reminder", "subject": "Fee reminder",
                          "emailBody": "Ple{school_name}ase pay", "smsBody": "Ple{school_name}ase pay"}]}
    mended = {"events": [{**broken["events"][0], "emailBody": "Please {school_name} pay", "smsBody": "Please {school_name} pay"}]}
    assert templates_problem(mended, before=broken) is None
    setting_rules.check("notification_templates", mended, before=broken)
    with pytest.raises(ValidationError):
        setting_rules.check("notification_templates", broken)


# ---- BUG-346 -------------------------------------------------------------------------

def test_member_departments_are_names():
    assert member_departments_problem({"by_user": {"u1": "Mathematics", "u2": "Accounts"}}) is None
    assert member_departments_problem({}) is None
    assert member_departments_problem({"by_user": {"u1": ""}})
    assert member_departments_problem({"by_user": {"u1": 5}})
    assert member_departments_problem({"by_user": {"u1": "x" * 129}})
    assert member_departments_problem({"by_user": ["Mathematics"]})
    with pytest.raises(ValidationError):
        setting_rules.check("member_departments", {"by_user": {"u1": "  "}})


def test_a_stored_member_department_is_not_rechecked():
    old = {"by_user": {"u1": "x" * 200}}
    assert member_departments_problem({"by_user": {**old["by_user"], "u2": "Science"}}, before=old) is None
