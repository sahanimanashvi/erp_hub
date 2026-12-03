"""Where a promotion may send a class: one class up, or the same class again.

Principal TEST 2 BUG-016: Promote Students took any target section, so a whole
Class 1 could be "promoted" straight into Class 7, or moved down a class. A
promotion is the next class in the school's own ladder, or a repeat (held back).

The ladder is the school's classes in teaching order: Nursery, LKG, UKG, then
the number in the class's name (Class 1 ... 12), the same rule the class pickers
sort by. ``level`` (Class Sequence) only places a class whose name carries no
number. Classes of one grade ("11 Science", "11 Commerce") are one rung, so
Class 10 may move into either stream of Class 11.

The school's highest class has no class above it: its students can repeat it
here, and leavers are marked Graduated (Students > Bulk Update) rather than
promoted into nothing.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

PRE_PRIMARY = ("nursery", "lkg", "ukg")
_NUMBER = re.compile(r"\d{1,9}")

Rung = tuple[int, int]


def class_rung(name: str | None, level: int | None = None) -> Rung:
    """A class's place in the ladder: (grade, pre-primary order)."""
    text = (name or "").strip().lower()
    if text in PRE_PRIMARY:
        return (0, PRE_PRIMARY.index(text))
    m = _NUMBER.search(text)
    grade = int(m.group(0)) if m else int(level or 0)
    return (grade, len(PRE_PRIMARY))


def promotion_problem(
    from_name: str | None,
    from_level: int | None,
    to_name: str | None,
    to_level: int | None,
    ladder: Iterable[tuple[str | None, int | None]],
) -> str | None:
    """Why students of one class can't move into another, or None when they can.

    ``ladder`` is every class of the school as (name, level); the two classes
    themselves are counted whether or not it carries them.
    """
    here = class_rung(from_name, from_level)
    there = class_rung(to_name, to_level)
    if there == here:
        return None  # the same class again: held back
    names_by_rung: dict[Rung, set[str]] = {}
    for name, level in [*ladder, (from_name, from_level), (to_name, to_level)]:
        names_by_rung.setdefault(class_rung(name, level), set()).add((name or "").strip())
    above = sorted(r for r in names_by_rung if r > here)
    this = (from_name or "this class").strip()
    if not above:
        return (
            f"{this} is the school's highest class, so its students can only repeat it here. "
            "Mark the ones who have left as Graduated in Students > Bulk Update."
        )
    nxt = above[0]
    if there == nxt:
        return None
    next_names = " or ".join(sorted(n for n in names_by_rung[nxt] if n)) or "the next class"
    target = (to_name or "that class").strip()
    if there < here:
        return (
            f"Students of {this} can't move down to {target}. "
            f"Promote them to {next_names}, or keep them in {this}."
        )
    return (
        f"Students of {this} can only move up to {next_names}, the next class, or repeat {this}. "
        f"{target} skips a class."
    )
