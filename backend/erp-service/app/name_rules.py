"""What a session (academic year) name and a class name must look like.

Every picker in the portal lists them, so a typo saved once shows up on every
screen: "20335-5003" in the Session filter of Assign Student To Route
(Principal BUG-258) and junk entries in the Class list of Student Pickup Id
Print (BUG-259). Checked when a session or class is added, and on an edit
only when the name changes, so a school's existing names keep working.
"""

from __future__ import annotations

import re

from skolar_common.exceptions import ValidationError

# 2025-26, 2025-2026, 2025/26, "Session 2025-26": a year and the one after it.
_YEARS = re.compile(r"(?<!\d)((?:19|20)\d{2})\s*[-–/]\s*(\d{4}|\d{2})(?!\d)")
_JUNK = {"test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "asdf", "qwerty",
         "na", "n/a", "nil", "none", "null"}


def session_name_problem(name: str) -> str | None:
    n = " ".join((name or "").split())
    if not n:
        return "A session needs a name, like 2025-26."
    m = _YEARS.search(n)
    if m:
        first, second = int(m.group(1)), m.group(2)
        nxt = int(second) if len(second) == 4 else (first // 100) * 100 + int(second)
        if len(second) == 2 and nxt < first:
            nxt += 100
        if nxt == first + 1:
            return None
    return "Name the session by its years, like 2025-26 or 2025-2026: a year and the one after it."


def class_name_problem(name: str) -> str | None:
    n = " ".join((name or "").split())
    if not n:
        return "A class needs a name."
    if len(n) > 64:
        return "A class name can be at most 64 characters."
    if not re.search(r"[A-Za-z0-9]", n) or not re.fullmatch(r"[A-Za-z0-9 .\-()/&'+]+", n):
        return "A class name uses letters, digits, spaces and . - ( ) / & ' + only, like Class 5, LKG or XI Science."
    if n.lower() in _JUNK:
        return "Give the class its real name, like Class 5 or LKG."
    # A number on its own is a standard, 1 to 12; any number in a name is at
    # most 4 digits (a year): "1234567" and "Class 99999" are typos.
    if re.fullmatch(r"\d+", n) and not 1 <= int(n) <= 12:
        return "A class named by its number alone is 1 to 12, like 5; otherwise name it, like Class 5 or LKG."
    if re.search(r"\d{5,}", n):
        return "Give the class its real name, like Class 5 or LKG."
    # One key held down ("aaaa") or a run of consonants ("sdfgh") is not a name.
    if re.search(r"(?i)([a-z])\1{3,}", n) or re.search(r"(?i)\b[b-df-hj-np-tv-xz]{5,}\b", n):
        return "Give the class its real name, like Class 5 or LKG."
    return None


def is_real_class_name(name: str) -> bool:
    return class_name_problem(name) is None


def is_real_session_name(name: str) -> bool:
    return session_name_problem(name) is None


def check_session_name(name: str) -> None:
    why = session_name_problem(name)
    if why:
        raise ValidationError(why)


def check_class_name(name: str) -> None:
    why = class_name_problem(name)
    if why:
        raise ValidationError(why)
