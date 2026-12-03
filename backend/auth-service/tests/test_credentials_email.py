"""The mail a new login gets: where to sign in, the address, the password.

A super-admin creating a school sends its principal this mail. It used to say
only "sign in at the principal portal", with no address to go to.
Nothing is sent here: ``send_email`` is replaced by a stand-in that records the
mail.
"""

from __future__ import annotations

import asyncio

import pytest
from app.services import email as mail
from app.settings import AuthSettings


def _settings(domain: str) -> AuthSettings:
    return AuthSettings(_env_file=None, portal_domain=domain)


@pytest.mark.parametrize(("domain", "site"), [
    ("skolarbot.com", "https://skolarbot.com"),
    ("demo.skolarbot.com", "https://demo.skolarbot.com"),
    # A local or private-network setup serves plain http; an https link there
    # would lead nowhere.
    ("localhost:3000", "http://localhost:3000"),
    ("127.0.0.1:3000", "http://127.0.0.1:3000"),
    ("10.0.0.7", "http://10.0.0.7"),
    ("erp.localhost", "http://erp.localhost"),
])
def test_site_and_login_page(domain, site):
    s = _settings(domain)
    assert s.site_url() == site
    assert s.login_page_url() == f"{site}/login"
    assert s.reset_page_url() == f"{site}/reset-password"


def test_reset_page_set_explicitly_still_wins():
    s = AuthSettings(_env_file=None, portal_domain="localhost:3000",
                     password_reset_url="https://example.org/reset/")
    assert s.reset_page_url() == "https://example.org/reset"


def _sent(monkeypatch, **kw) -> dict:
    seen: dict = {}

    async def fake_send(settings, *, to, subject, body_text):
        seen.update(to=to, subject=subject, body=body_text)
        return True

    monkeypatch.setattr(mail, "send_email", fake_send)
    assert asyncio.run(mail.send_temp_password_email(_settings("skolarbot.com"), **kw)) is True
    return seen


def test_principal_mail_has_link_login_and_password(monkeypatch):
    seen = _sent(monkeypatch, to="head@greenfield.edu", password="Maple-Tiger-42",
                 school_name="Greenfield School", role="principal")
    assert seen["to"] == "head@greenfield.edu"
    assert seen["subject"] == "Your Skolar login credentials"
    body = seen["body"]
    assert "A principal account has been set up for you at Greenfield School." in body
    assert "Sign in at:         https://skolarbot.com/login" in body
    assert "Login email:        head@greenfield.edu" in body
    assert "Temporary password: Maple-Tiger-42" in body
    assert "change your password from Settings → Security" in body


def test_without_a_school_or_role(monkeypatch):
    body = _sent(monkeypatch, to="owner@x.edu", password="pw-123456")["body"]
    assert "A principal account has been set up for you at your school." in body
    assert "https://skolarbot.com/login" in body
