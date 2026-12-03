"""Bug sheet round 9, Principal BUG-42/44/51: e-mail and SMS reach the people picked.

A send used to e-mail only the address on each LOGIN: most students and parents
have none, and bulk-made logins carry a made-up sign-in address, so a class
e-mail reached nobody. It also fanned out on every configured channel (an
e-mail send texted too) and prefixed an SMS with the subject, which no DLT
template matches. These pin the replacement.
"""

from __future__ import annotations

import asyncio
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import outbound  # noqa: E402
from app.schemas import OutboundSend  # noqa: E402

S1 = "11111111-1111-1111-1111-111111111111"
SEC = "22222222-2222-2222-2222-222222222222"


class _Res:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None


class DB:
    """Answers each query with the rows queued for the first matching marker."""

    def __init__(self, answers: dict[str, list]):
        self.answers, self.sql = answers, []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.sql.append((sql, params))
        for marker, rows in self.answers.items():
            if marker in sql:
                return _Res(rows)
        return _Res([])


def _contacts(body: OutboundSend, answers: dict[str, list], recipients=()):
    db = DB(answers)
    return db, asyncio.run(outbound._contacts(db, body, list(recipients)))


def test_a_section_send_reads_the_students_and_parents_records() -> None:
    db, got = _contacts(
        OutboundSend(channel="email", audience_type="section", audience_value=SEC, body="x"),
        {"FROM students s WHERE": [("kid@x.in", None)], "FROM guardians g JOIN": [("mum@x.in", "98765 43210")]},
    )
    assert ("kid@x.in", None) in got and ("mum@x.in", "98765 43210") in got
    assert all(p == {"sec": SEC} for _, p in db.sql)


def test_login_only_addresses_are_not_mailboxes() -> None:
    _, got = _contacts(
        OutboundSend(channel="email", audience_type="students", ids=[S1], body="x"),
        {"FROM users": [("student.adm-1@students.skolarbot.com", None), ("parent.p-1@parents.skolarbot.com", None)]},
        recipients=["33333333-3333-3333-3333-333333333333"],
    )
    assert got == [(None, None), (None, None)]


def test_employees_are_reached_through_the_staff_records() -> None:
    db, got = _contacts(
        OutboundSend(channel="sms", audience_type="role", audience_value="staff", body="x"),
        {"FROM staff WHERE COALESCE(status": [("t@x.in", "9876543210")]},
    )
    assert got == [("t@x.in", "9876543210")]
    db, _ = _contacts(OutboundSend(channel="sms", audience_type="staff", ids=[S1], body="x"), {})
    assert any("FROM staff WHERE id = ANY" in sql for sql, _ in db.sql)


def test_one_copy_per_address() -> None:
    contacts = [("Mum@X.in", "+91 98765-43210"), ("mum@x.in", "9876543210"), (None, outbound._phone("12345"))]
    assert outbound._addresses("email", contacts) == ["Mum@X.in"]
    assert outbound._addresses("sms", contacts) == ["+91 98765-43210"]
    assert outbound._real_email("no-at-sign") is None


def test_an_sms_is_the_message_alone_with_its_dlt_id(monkeypatch) -> None:
    sent = []
    monkeypatch.setattr(outbound.channels, "send_sms", lambda to, body, template_id=None: sent.append((to, body, template_id)) or True)
    monkeypatch.setattr(outbound.channels, "send_email", lambda *a: (_ for _ in ()).throw(AssertionError("no e-mail on an SMS send")))
    assert outbound._deliver("sms", ["9876543210"], "Message from your school", "School is closed", "1207") == 1
    assert sent == [("9876543210", "School is closed", "1207")]


def test_the_outcome_names_what_happened(monkeypatch) -> None:
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    status, detail = outbound._provider_outcome("email", 0, 12)
    assert status == "not_configured" and "No e-mail provider" in detail and "12 e-mail addresses on file" in detail
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: True)
    assert outbound._provider_outcome("email", 0, 0)[0] == "failed"
    assert outbound._provider_outcome("email", 3, 5) == ("partial", "3 of 5 e-mails accepted by the provider (5 e-mail addresses on file).")
    assert outbound._provider_outcome("email", 5, 5)[0] == "sent"


def test_dlt_id_is_read_from_the_saved_template() -> None:
    db = DB({"cfg-sms-template": [(" 1207161 ",)]})
    assert asyncio.run(outbound._dlt_id(db, "Holiday")) == "1207161"
    assert asyncio.run(outbound._dlt_id(DB({}), None)) is None
