"""Who is in each house, from the students themselves (Principal BUG-306,
BUG-309, BUG-310).

A house's members, boys and girls, and junior / middle / senior counts were
typed into the Add House form, so they described nothing and stayed 0 when
nobody typed them. A student's house is kept on their current enrollment
(``student_enrollments.house_id``, already in the schema), and every count is
worked out from those students. Houses span all classes; the old typed count
columns stay in the table, unread.

Levels by class: junior up to class 5 (pre-primary included), middle 6 to 8,
senior 9 and above. The class is read from its name ("Class 9", "Grade 10",
"IX", "Nursery"), not from ``classes.level``, which is the Add Class screen's
sequence: a school numbering Nursery 1, LKG 2, UKG 3 put Class 6 in "senior"
and its breakdown never matched the classes (Principal BUG-311, round 2).

Which classes a house takes (Principal BUG-306, round 2) is the school's
``house_classes`` settings document, ``{house_id: ["Class 6", ...]}``: no
column on ``houses`` and so no migration. A house with no list takes every
class. Classes are kept by name, so a list survives the next session's classes.
"""

from __future__ import annotations

import re
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SchoolClass, SchoolSetting, Student, StudentEnrollment

HOUSE_CLASSES_KEY = "house_classes"

COUNTS = ("members", "male", "female", "junior", "middle", "senior")


_ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8, "ix": 9, "x": 10, "xi": 11, "xii": 12}
_PRE_PRIMARY = ("nursery", "pre", "lkg", "ukg", "kg", "play", "prep", "kinder")


def class_number(name: str | None, level: int | None = None) -> int:
    """The class a class's name says: "Class 9" 9, "Grade X" 10, "UKG" 0.
    Falls back to the sequence number only when the name carries none."""
    n = " ".join(str(name or "").lower().replace("-", " ").split())
    m = re.search(r"\b(\d{1,2})(st|nd|rd|th)?\b", n)
    if m:
        return int(m.group(1))
    for w in n.split():
        if w in _ROMAN:
            return _ROMAN[w]
    if any(n.startswith(p) or f" {p}" in n for p in _PRE_PRIMARY):
        return 0
    return int(level or 0)


def class_key(name: str | None) -> str:
    return " ".join(str(name or "").split()).lower()


def takes_class(classes: list[str] | None, class_name: str | None) -> bool:
    """Whether a house with this class list takes a student of this class.
    No list: every class."""
    if not classes:
        return True
    return class_key(class_name) in {class_key(c) for c in classes}


async def house_classes(db: AsyncSession) -> dict[str, list[str]]:
    """{house_id: [class names]} for the houses that take only some classes."""
    value = await db.scalar(select(SchoolSetting.value).where(SchoolSetting.key == HOUSE_CLASSES_KEY))
    if not isinstance(value, dict):
        return {}
    return {str(k): [str(c) for c in v] for k, v in value.items() if isinstance(v, list) and v}


def with_house_classes(current: dict | None, house_id: str, classes: list[str] | None) -> dict:
    """The ``house_classes`` document with one house's list set (or, with an
    empty list, cleared: the house takes every class)."""
    out = {str(k): v for k, v in (current or {}).items() if isinstance(v, list) and v}
    names = list(dict.fromkeys(" ".join(str(c).split()) for c in (classes or []) if str(c).strip()))
    if names:
        out[str(house_id)] = names
    else:
        out.pop(str(house_id), None)
    return out


def level_band(level: int | None) -> str:
    lv = int(level or 0)
    return "junior" if lv <= 5 else "middle" if lv <= 8 else "senior"


def gender_band(g: str | None) -> str | None:
    g = (g or "").strip().lower()
    return "male" if g in ("m", "male", "boy") else "female" if g in ("f", "female", "girl") else None


async def current_members(db: AsyncSession) -> list[tuple[str, Student, int | None]]:
    """(house_id, student, class number) for every active student placed in a house."""
    rows = (await db.execute(
        select(StudentEnrollment.house_id, Student, SchoolClass.name, SchoolClass.level)
        .join(Student, Student.id == StudentEnrollment.student_id)
        .outerjoin(SchoolClass, SchoolClass.id == StudentEnrollment.class_id)
        .where(StudentEnrollment.is_current.is_(True), StudentEnrollment.status == "active",
               StudentEnrollment.house_id.is_not(None))
    )).all()
    return [(str(h), s, class_number(name, lv)) for h, s, name, lv in rows]


def pick_house(eligible: list[str], in_section: dict[str, int], total: dict[str, int], order: dict[str, int]) -> str:
    """The house a student joins when the school auto-assigns: the one with the
    fewest of the student's section, then the fewest overall, then the first
    made. Keeps each section, and the houses, even."""
    return min(eligible, key=lambda h: (in_section.get(h, 0), total.get(h, 0), order.get(h, 0)))


def tally(members: list[tuple[str, Student, int | None]]) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = defaultdict(lambda: dict.fromkeys(COUNTS, 0))
    for house_id, student, level in members:
        t = out[house_id]
        t["members"] += 1
        t[level_band(level)] += 1
        g = gender_band(getattr(student, "gender", None))
        if g:
            t[g] += 1
    return out
