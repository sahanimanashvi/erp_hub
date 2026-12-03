"""TRN-034: Manage Driver Detail refuses an age that is not a number and a malformed email."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "transport" / "driver" / "page.tsx"
SOURCE = PAGE.read_text(encoding="utf-8")


def _pattern(after: str) -> re.Pattern[str]:
    return re.compile(re.search(after + r"/(.+?)/\.test", SOURCE).group(1))


def test_age_must_be_digits() -> None:
    # The rule lives in transport-rules.ts since Principal BUG-043 (18 to 70).
    assert "driverAgeProblem(age)" in SOURCE
    rules = (ERP / "frontend" / "website" / "portals" / "principal" / "lib" / "transport-rules.ts").read_text(encoding="utf-8")
    fn = rules[rules.index("export function driverAgeProblem("):]
    pattern = re.compile(re.search(r"!/(.+?)/\.test", fn).group(1))
    assert pattern.match("42") and not pattern.match("abc")
    assert "Age must be a whole number from ${DRIVER_AGE_MIN} to ${DRIVER_AGE_MAX}." in fn


def test_a_filled_email_must_look_like_one() -> None:
    pattern = _pattern(r"email\.trim\(\) && !")
    assert pattern.match("driver@example.com") and not pattern.match("not-an-email")
    assert 'setError("Enter a valid email address.")' in SOURCE
