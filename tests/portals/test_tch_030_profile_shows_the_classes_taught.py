"""TCH-030: a teacher's own profile says which classes and subjects they teach.

All four tabs rendered their rows, and most of the dashes on them are known
placeholders the case's SUSPECT note already accounts for — Nationality,
Marital Status, Languages Known, every Preferences row, every Security row.
Two were not:

    Subjects          —
    Classes Assigned  —

for a teacher who is class teacher of 5-A and takes Maths periods for it on the
timetable.

Both rows read `profile.subjects` and `profile.classes`, free-text arrays on
the staff record that exist only if the school office typed them in. The portal
already knew the answer: `useMyClasses` derives a teacher's sections from their
timetable slots, their teaching assignments and the sections they are class
teacher of — the same rule the API enforces — and carries the subject ids with
them.

The office's own list still wins where it exists; the derived one is the
fallback, which is what turns the dash into an answer.
"""

from __future__ import annotations

import pathlib
import re

# The profile is the Profile tab of Account now (Teacher TEST 2 BUG-024);
# /profile redirects there.
PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "account" / "page.tsx"
)


def _source() -> str:
    return PAGE.read_text()


def test_the_two_rows_no_longer_read_the_staff_record_alone():
    """The defect: `list(p.classes)` and `list(p.subjects)` and nothing else."""
    source = _source()
    professional = re.search(r'pageTab === "professional" && \((.*?)\n        \)\}', source, re.S)
    assert professional is not None, "the Professional tab is gone"
    body = professional.group(1)
    assert "p.classes" not in body, "Classes Assigned still reads the staff record alone"
    assert "p.subjects" not in body, "Subjects still reads the staff record alone"
    assert "<Chips items={assignedClasses} />" in body
    assert "<Chips items={taughtSubjects} />" in body


def test_the_classes_come_from_the_teachers_own_sections():
    source = _source()
    assert "const myClasses = useMyClasses();" in source, (
        "the profile does not consult the teacher's real sections"
    )
    derived = re.search(r"const assignedClasses = useMemo\(\(\) => \{(.*?)\n  \}, ", source, re.S)
    assert derived is not None, "assignedClasses is gone"
    body = derived.group(1)
    assert "myClasses.options.map((o) => o.label)" in body, (
        "the class list is not built from the teacher's sections"
    )


def test_the_subjects_are_resolved_to_names():
    """Ids are on the hook; a teacher must not be shown a uuid."""
    source = _source()
    derived = re.search(r"const taughtSubjects = useMemo\(\(\) => \{(.*?)\n  \}, ", source, re.S)
    assert derived is not None, "taughtSubjects is gone"
    body = derived.group(1)
    assert "myClasses.subjectIdsBySection" in body
    assert "nameById.get(id)" in body, "subject ids are not turned into names"
    assert "if (name)" in body, "an unresolved subject id would be shown as-is"


def test_what_the_office_recorded_still_wins():
    """A school may record a class taken on cover, or a subject taught elsewhere.
    The derived list is a fallback for the empty case, not a replacement — so a
    school that does fill these in sees exactly what it typed.
    """
    source = _source()
    for name, field in (("assignedClasses", "p.classes"), ("taughtSubjects", "p.subjects")):
        derived = re.search(rf"const {name} = useMemo\(\(\) => \{{(.*?)\n  \}}, ", source, re.S)
        body = derived.group(1)
        assert f"if (strings({field}).length) return strings({field});" in body, (
            f"{name} no longer prefers what the office recorded"
        )


def test_an_answerless_row_is_still_a_dash_and_not_an_empty_string():
    """A teacher with no sections at all must not get a blank cell: both rows are
    shown through Chips, which prints a dash for an empty list."""
    source = _source()
    assert "if (items.length === 0) return <>—</>;" in source
    assert "<Chips items={assignedClasses} />" in source and "<Chips items={taughtSubjects} />" in source


def test_a_class_is_listed_once():
    """A teacher holding several periods in one section has it once.
    `useMyClasses` already de-duplicates its options, but the subject set is
    per section, so the same subject across two sections would otherwise be
    named twice.
    """
    source = _source()
    assert "[...new Set(myClasses.options.map((o) => o.label))]" in source, "the class list is not de-duplicated"
    assert "const names = new Set<string>();" in source, "the subject list is not de-duplicated"


def test_the_known_placeholder_rows_are_left_alone():
    """The case accepts these as placeholders; inventing values would be worse.

    They are listed in its SUSPECT note, and the page says so in a comment.
    This fix was only ever about the two rows that DO have a source.
    """
    source = _source()
    assert '{ label: "Nationality", value: "—"' in source
    assert '{ label: "Marital Status", value: "—"' in source
    assert '{ label: "Languages Known", value: "—"' in source
    assert "No backend source for these" in source, (
        "the comment explaining the placeholder rows is gone"
    )
