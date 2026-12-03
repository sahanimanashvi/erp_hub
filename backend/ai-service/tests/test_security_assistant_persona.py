"""Security regression: the assistant's persona follows the caller's role.

The persona picks the assistant's tools, and the tools read the school's
records with no role check of their own. It came from the request body, so a
parent or a student who sent ``persona: "principal"`` was handed class rosters,
fee defaulters, staff attendance and leave, and ``"platform"`` read the
platform's admin activity log.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-for-assistant-persona-0123456789")
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost:5432/x")

from app.api.routes.assistant import persona_for  # noqa: E402
from app.assistant import PERSONAS  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

ROUTES = Path(__file__).resolve().parents[1] / "app" / "api" / "routes" / "assistant.py"


def _p(role):
    return Principal(user_id="u1", school_id="s1", role=role)


@pytest.mark.parametrize("role,own", [
    (Role.PARENT, "parent"), (Role.STUDENT, "student"), (Role.TEACHER, "teacher"),
    (Role.ACCOUNTANT, "teacher"), (Role.HR, "teacher"), (Role.STAFF, "teacher"),
])
@pytest.mark.parametrize("asked", ["principal", "admin", "platform"])
def test_a_school_member_cannot_ask_as_a_principal_or_the_platform(role, own, asked) -> None:
    assert persona_for(_p(role), asked) == own


@pytest.mark.parametrize("role,own", [
    (Role.PARENT, "parent"), (Role.STUDENT, "student"), (Role.TEACHER, "teacher"),
    (Role.PRINCIPAL, "principal"),
])
def test_each_portal_keeps_the_persona_it_sends(role, own) -> None:
    assert persona_for(_p(role), own) == own


def test_a_principal_may_use_the_admin_persona_but_not_the_platform() -> None:
    assert persona_for(_p(Role.PRINCIPAL), "admin") == "admin"
    assert persona_for(_p(Role.PRINCIPAL), "platform") == "principal"


def test_the_super_admin_may_use_any_persona() -> None:
    for persona in PERSONAS:
        assert persona_for(_p(Role.SUPERADMIN), persona) == persona


def test_no_role_or_an_unknown_persona_gets_the_narrowest() -> None:
    assert persona_for(Principal(user_id="u1", school_id="s1", role=None), "principal") == "student"
    assert persona_for(_p(Role.TEACHER), "made-up") == "teacher"
    assert persona_for(_p(Role.TUTOR), "teacher") == "student"


def test_every_handler_decides_the_persona_by_role() -> None:
    src = ROUTES.read_text(encoding="utf-8")
    assert len(re.findall(r"persona = persona_for\(principal, ", src)) == 3
    assert "body.persona if body.persona in PERSONAS" not in src
    assert "persona if persona in PERSONAS" not in src
