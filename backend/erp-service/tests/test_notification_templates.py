"""The school's own notification wording (master spec §31).

Setup → Notification Templates offers twelve events; one of them was read by
anything. These tests are about the resolver that fixed that, and mostly about its
fallbacks: a sender that raises because nobody wrote a template is worse than one
that sends our sentence.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.notification_templates import (  # noqa: E402
    EVENTS,
    event_keys,
    find,
    render,
    wording,
)


def doc(*rows: dict) -> dict:
    return {"events": list(rows)}


# ---- placeholders ----

def test_a_placeholder_is_substituted():
    assert render("Hello {student_name}", {"student_name": "Riya"}) == "Hello Riya"


def test_an_unknown_placeholder_is_left_as_written():
    # A school that typed {studnet_name} sees it in the message, which is how they
    # find out. Blanking it would hide the typo and read as our bug.
    assert render("Hi {studnet_name}", {"student_name": "Riya"}) == "Hi {studnet_name}"


def test_a_known_placeholder_with_no_value_becomes_empty_not_the_word_none():
    assert render("Due {due_date}.", {"due_date": None}) == "Due ."


def test_numbers_and_dates_are_stringified():
    assert render("{amount_due}", {"amount_due": 1200}) == "1200"


def test_a_template_with_no_placeholders_is_returned_as_it_is():
    assert render("The school is closed tomorrow.", {}) == "The school is closed tomorrow."


def test_an_empty_template_does_not_raise():
    assert render("", {"a": 1}) == ""


# ---- finding a school's row ----

def test_an_event_is_found_by_the_name_the_settings_screen_uses():
    row = {"name": "Fee Due Reminder", "subject": "Fees due"}
    assert find(doc(row), "fee_due_reminder") == row


def test_spacing_and_case_cannot_disconnect_a_template_from_its_sender():
    for name in ("fee due reminder", "FEE DUE REMINDER", "FeeDueReminder", "Fee  Due  Reminder"):
        assert find(doc({"name": name, "subject": "x"}), "fee_due_reminder") is not None, name


def test_the_canonical_key_is_accepted_too():
    assert find(doc({"name": "fee_due_reminder"}), "fee_due_reminder") is not None


def test_an_archived_template_is_treated_as_absent():
    # A school archived it to stop using its wording, not to stop the notification.
    row = {"name": "Holiday Notice", "subject": "x", "status": "Archived"}
    assert find(doc(row), "holiday_notice") is None


def test_a_draft_template_is_still_used():
    # Only Archived means "stop using this". Draft is a school mid-edit, and its
    # wording is what it has chosen so far.
    row = {"name": "Holiday Notice", "subject": "x", "status": "Draft"}
    assert find(doc(row), "holiday_notice") is not None


def test_an_empty_or_malformed_document_finds_nothing_rather_than_raising():
    for bad in ({}, {"events": None}, {"events": "nope"}, {"events": [None, 3, "x"]}):
        assert find(bad, "fee_received") is None


def test_an_unknown_event_key_finds_nothing():
    assert find(doc({"name": "Fee Received"}), "not_an_event") is None


# ---- falling back ----

def test_no_template_means_our_wording():
    assert wording(None, fallback_subject="S", fallback_body="B") == ("S", "B")


def test_a_school_that_reworded_only_the_subject_keeps_our_body():
    # Field by field, so a half-filled template does not lose both.
    assert wording({"subject": "Fees due"}, fallback_subject="S", fallback_body="B") == (
        "Fees due", "B"
    )


def test_a_blank_field_falls_back_rather_than_sending_nothing():
    assert wording({"subject": "   ", "emailBody": ""}, fallback_subject="S",
                   fallback_body="B") == ("S", "B")


def test_the_longest_form_body_wins_among_the_channels():
    row = {"emailBody": "email", "smsBody": "sms", "pushBody": "push"}
    assert wording(row, fallback_subject="S", fallback_body="B")[1] == "email"
    assert wording({"smsBody": "sms", "pushBody": "push"}, fallback_subject="S",
                   fallback_body="B")[1] == "sms"
    assert wording({"pushBody": "push"}, fallback_subject="S", fallback_body="B")[1] == "push"


# ---- the registry ----

def test_every_event_has_a_key_a_label_and_variables():
    for e in EVENTS:
        assert e.key and e.label and e.variables


def test_event_keys_are_unique():
    assert len(set(event_keys())) == len(EVENTS)


@pytest.mark.parametrize("key", [
    "fee_due_reminder", "fee_received", "homework_assigned", "holiday_notice",
    "ptm_reminder",
])
def test_the_events_a_sender_now_reads_are_all_registered(key):
    assert key in event_keys()
