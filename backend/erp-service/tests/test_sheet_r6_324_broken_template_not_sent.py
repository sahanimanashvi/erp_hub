"""Principal BUG-324, round 6: "Your saved Fee Due Reminder message is broken: it
reads 'Ple{school_name}ase pay…', so parents will get 'PleFaltu Public Schoolase
pay'".

Round 2 put a variable in at the caret, refused a glued one on save and flagged
a saved one on the screen. The template the school had already saved stayed in
its settings, though, and every sender still sent it as it was: parents kept
getting "PleFaltu Public Schoolase pay". Now a subject or body that would arrive
broken (a variable inside a word, a brace left open) is not sent; that field
falls back to the built-in wording until the school mends it.
"""

from __future__ import annotations

import asyncio
import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.setting_rules import template_problem  # noqa: E402
from skolar_common.notification_templates import broken, render_event, wording  # noqa: E402

FALLBACK_SUBJECT = "Fee reminder"
FALLBACK_BODY = "{amount_due} is outstanding on '{invoice_title}'. Please pay at your earliest convenience."
VALUES = {"school_name": "Faltu Public School", "amount_due": "₹5000", "invoice_title": "Term 2",
          "student_name": "Riya"}


class _DB:
    """The settings row a sender reads, as the database hands it back."""

    def __init__(self, document: dict):
        self.document = document

    async def execute(self, *_a, **_k):
        return SimpleNamespace(first=lambda: SimpleNamespace(value=self.document))


def _send(row: dict) -> tuple[str, str]:
    doc = {"events": [{"key": "fee_due_reminder", "name": "Fee Due Reminder", "status": "Active", **row}]}
    return asyncio.run(render_event(_DB(doc), "fee_due_reminder", fallback_subject=FALLBACK_SUBJECT,
                                    fallback_body=FALLBACK_BODY, values=VALUES))


def test_the_saved_broken_reminder_no_longer_reaches_parents() -> None:
    subject, body = _send({"subject": "Fees due at {school_name}", "emailBody": "Ple{school_name}ase pay {amount_due}.",
                           "smsBody": "Ple{school_name}ase pay {amount_due}."})
    assert "PleFaltu" not in body and "Schoolase" not in body
    assert body == "₹5000 is outstanding on 'Term 2'. Please pay at your earliest convenience."
    # Only the broken field falls back: the school's own subject is still theirs.
    assert subject == "Fees due at Faltu Public School"


def test_a_broken_subject_falls_back_and_a_good_body_is_kept() -> None:
    subject, body = _send({"subject": "Fee{school_name}s", "emailBody": "Please pay {amount_due} to {school_name}."})
    assert subject == FALLBACK_SUBJECT
    assert body == "Please pay ₹5000 to Faltu Public School."


def test_a_mended_template_is_sent_as_written() -> None:
    subject, body = _send({"subject": "Fees", "emailBody": "Please {school_name} pay {amount_due}."})
    assert (subject, body) == ("Fees", "Please Faltu Public School pay ₹5000.")


@pytest.mark.parametrize("text", [
    "Ple{school_name}ase pay", "Dear{student_name}", "{student_name}ji", "पे{school_name}", "Pay {amount_due",
    "Pay amount_due}", "Pay {Amount Due}",
])
def test_what_counts_as_broken(text: str) -> None:
    assert broken(text)
    # The settings API refuses the same wording on save.
    assert template_problem(text)


@pytest.mark.parametrize("text", [
    "", "Please pay {amount_due}.", "Dear {student_name}, ({amount_due})", "– {school_name}", "'{invoice_title}'",
    "Hi {studnet_name}",  # an unknown name is still sent as written, so the school sees its typo
])
def test_what_is_not(text: str) -> None:
    assert not broken(text)


def test_wording_field_by_field() -> None:
    row = {"subject": "Fee{school_name}", "emailBody": "", "smsBody": "Ple{school_name}ase"}
    assert wording(row, fallback_subject="S", fallback_body="B") == ("S", "B")
