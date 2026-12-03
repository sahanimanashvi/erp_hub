"""Principal BUG-135 to BUG-137: Site Settings are checked, reach the site, and
no sample school's facts or initials show as the real school's."""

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

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.site import _with_defaults, check_contact, initials_of  # noqa: E402

NAME = "Green Valley Public School"


@pytest.mark.parametrize("bad", [{"phone": "call the office"}, {"phone": "12345"}, {"email": "office.school.in"}, {"email": "a@b"}])
def test_bad_contact_is_refused(bad) -> None:
    with pytest.raises(AppError):
        check_contact(bad)


@pytest.mark.parametrize("good", [{"phone": "9876543210"}, {"phone": "+91 522 4001900"}, {"email": "office@gvps.edu.in"}, {}])
def test_good_contact_is_kept(good) -> None:
    check_contact(good)


def test_site_settings_reach_the_template_keys() -> None:
    c = _with_defaults("heritage", {"address": "12 MG Road, Pune", "phone": "9876543210", "email": "o@gv.in", "tagline": "Since 1990", "logo_url": "https://x/logo.png"}, NAME)
    assert c["profile.address"] == "12 MG Road, Pune"
    assert c["profile.phone"] == "9876543210"
    assert c["profile.tagline"] == "Since 1990"
    assert c["profile.logo"] == "https://x/logo.png"
    assert c["profile.contact"] == [{"line": "9876543210"}, {"line": "o@gv.in"}]


@pytest.mark.parametrize("template", ["heritage", "earlyyears", "vidya", "modern", "boarding", "results"])
def test_a_gallery_sample_never_shows_another_schools_facts(template) -> None:
    c = _with_defaults(template, {}, NAME, {}, sample=True)
    text = repr({k: v for k, v in c.items() if k.startswith("profile.")})
    assert "Lucknow" not in text and "Bengaluru" not in text
    assert c["profile.crest"] == "GV"


def test_the_school_facts_fill_the_sample() -> None:
    c = _with_defaults("heritage", {}, NAME, {"profile.address": "Pune"}, sample=True)
    assert c["profile.address"] == "Pune"


@pytest.mark.parametrize(("name", "ini"), [(NAME, "GV"), ("St. Francis Public School", "SF"), ("Vidyalaya", "VI"), ("The Doon School", "DO")])
def test_initials(name, ini) -> None:
    assert initials_of(name) == ini
