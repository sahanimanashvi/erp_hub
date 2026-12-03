"""Teaching order for classes: Nursery, LKG, UKG, then Class 1, 2 … 12.

One rule for every list that offers classes or sections, so the pickers on
every portal agree (Teacher BUG-005: "random class selection on the dropdown,
universal problem on every portal").

`level` (Class Sequence) is only filled in when somebody typed it, and nothing
on the Add Class form asks, so in practice every class sits at level 0 and a
name sort reads text: Class 1, Class 10, Class 11, Class 12, Class 2. The
number in the class's NAME is its grade instead. The name's number also beats
a stored level (Principal BUG-018): a class renamed from "Class 9" to
"Class 13" keeps level 9, and ordering by level put it between 9 and 10.
`level` still orders a class whose name has no number, and breaks ties
("11 Science" / "11 Commerce"). At most 9 digits are read, so the cast cannot
overflow on an old junk name.
"""

from __future__ import annotations

from sqlalchemy import Integer, case, cast, func

from app.models import SchoolClass

PRE_PRIMARY = ("nursery", "lkg", "ukg")


def class_teaching_order(cls=SchoolClass) -> list:
    """ORDER BY keys for `cls` (the SchoolClass entity or an alias of it)."""
    lowered = func.lower(func.trim(cls.name))
    grade = case(
        (lowered.in_(PRE_PRIMARY), 0),
        else_=func.coalesce(
            cast(func.nullif(func.substring(cls.name, r"[0-9]{1,9}"), ""), Integer), cls.level, 0
        ),
    )
    pre_primary = case(*((lowered == n, i) for i, n in enumerate(PRE_PRIMARY)), else_=len(PRE_PRIMARY))
    return [grade, pre_primary, cls.level, cls.name]
