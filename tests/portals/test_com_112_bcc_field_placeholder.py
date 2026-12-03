"""COM-112: the Bcc Email box on Email Template asks for a Bcc address, not a Cc one."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "configuration" / "email-template" / "page.tsx"


def _placeholder(label: str) -> str:
    match = re.search(r"<Lbl>" + label + r"</Lbl><input[^\n]*?placeholder=\"([^\"]*)\"", PAGE.read_text(encoding="utf-8"))
    assert match, label
    return match.group(1)


def test_bcc_says_bcc() -> None:
    assert _placeholder("Bcc Email") == "Enter BCC Email"


def test_cc_and_bcc_differ() -> None:
    assert _placeholder("Cc Email") != _placeholder("Bcc Email")
