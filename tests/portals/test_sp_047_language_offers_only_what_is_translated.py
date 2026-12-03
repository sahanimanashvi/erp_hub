"""SP-047: the profile's Language row offers only languages the portal is shown in.

Choosing Hindi used to save and relabel the row while every page stayed in
English. Until the portal is translated, only English can be picked; the
others are listed as coming, and an old saved choice is not claimed by the row.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)"
PAGE = WEB / "profile" / "page.tsx"
APP = ERP.parent / "mobile" / "skolar_app" / "lib" / "features" / "student"
APP = APP / "student_profile_extras.dart"
ONLY_ENGLISH = {"en-IN": True, "hi-IN": False, "mr-IN": False, "ta-IN": False, "bn-IN": False}


def _web_languages() -> dict[str, bool]:
    src = PAGE.read_text(encoding="utf-8")
    block = src[src.index("const LANGUAGES = [") :]
    block = block[: block.index("];")]
    rows = re.findall(r'code: "([a-z]{2}-IN)",[^}]*?ready: (true|false)', block)
    assert len(rows) == 5, block
    return {code: ready == "true" for code, ready in rows}


def test_only_english_can_be_chosen_on_the_web() -> None:
    assert _web_languages() == ONLY_ENGLISH


def test_the_untranslated_options_are_disabled_and_marked() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert "disabled={!l.ready}" in src
    assert "Coming soon" in src
    assert "The portal is in English for now." in src


def test_the_row_does_not_claim_an_untranslated_choice() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert 'const language = saved?.ready ? saved.code : "en-IN";' in src


def test_the_app_matches_the_web() -> None:
    src = APP.read_text(encoding="utf-8")
    rows = re.findall(r"\('([a-z]{2}-IN)', '[^']+', (true|false)\)", src)
    assert {code: ready == "true" for code, ready in rows} == ONLY_ENGLISH
    assert "enabled: l.$3" in src
    assert "kLanguages.any((l) => l.$1 == code && l.$3)" in src
