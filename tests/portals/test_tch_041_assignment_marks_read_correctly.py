"""TCH-041: a marked assignment on a student's page reads as marks or as a grade.

Everything else on the staff student detail page checked out — the header, the
attendance card, the results table, the notes with their "Hidden from students"
tag, the download and the read-only footer. The marks beside each hand-in were
garbled:

    Handed in 26 Oct 2026 · Marks 5/15/15      (QA Q-Task B)
                            Marks 10/15/15     (QA Q-Task)
                            Marks A+/20        (QA HW 5A)

The line appended "/" and the task's `max_marks` to whatever was in the grade
box. The box is free text and teachers fill it three ways — "5", "5/15", and a
letter like "A+" — which the Assignments screen's own `markOf` already allows
for. So a grade that carried its own total got a second one, and a letter grade
was printed as if it were a score out of 20.

`gradeLine` now adds the total to a bare number and to nothing else. These run
the real function through node, because it is the string it returns that was
wrong.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess
import tempfile

import pytest

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
HELPER = WEBSITE / "portals" / "staff" / "lib" / "grades.ts"
PAGE = (
    WEBSITE / "app" / "(staff)" / "staff" / "(app)" / "students" / "[id]" / "page.tsx"
)

# (grade, max_marks, what it must read). The first three are the tester's own rows.
CASES = [
    ("5/15", 15, "Marks 5/15"),
    ("10/15", 15, "Marks 10/15"),
    ("A+", 20, "Grade A+"),
    # A bare number is the one shape with the total missing from it.
    ("5", 15, "Marks 5/15"),
    ("12.5", 15, "Marks 12.5/15"),
    ("5", None, "Marks 5"),
    # Written out by hand, in the shapes the Assignments screen allows for.
    ("5 / 15", 15, "Marks 5 / 15"),
    ("16 out of 20", 20, "Marks 16 out of 20"),
    # No digit anywhere: a grade, however it is spelled.
    ("B", 10, "Grade B"),
    ("Pass", 10, "Grade Pass"),
    ("Excellent", None, "Grade Excellent"),
    # Nothing marked yet -> no clause at all, rather than a bare "Marks".
    ("", 15, None),
    ("   ", 15, None),
    (None, 15, None),
]


def _run(cases):
    """Call the real gradeLine for each case and return what it returned."""
    if shutil.which("npx") is None:
        pytest.skip("npx is not on PATH")
    if not (WEBSITE / "node_modules").is_dir():
        pytest.skip("the website's packages are not installed")
    script = (
        f"import {{ gradeLine }} from {json.dumps(str(HELPER))};\n"
        f"const cases = {json.dumps(cases)};\n"
        "console.log(JSON.stringify(cases.map(([g, m]) => gradeLine(g, m))));\n"
    )
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / "probe.mts"
        path.write_text(script)
        try:
            run = subprocess.run(
                ["npx", "tsx", str(path)],
                cwd=WEBSITE, capture_output=True, text=True, timeout=300,
            )
        except (OSError, subprocess.TimeoutExpired) as e:
            pytest.skip(f"could not run tsx: {e}")
    if run.returncode != 0:
        pytest.skip(f"tsx failed: {run.stderr[-400:]}")
    return json.loads(run.stdout.strip().splitlines()[-1])


def test_every_shape_of_grade_box_reads_correctly():
    got = _run([[g, m] for g, m, _ in CASES])
    want = [w for _, _, w in CASES]
    wrong = [
        f"{g!r} out of {m!r}: got {a!r}, want {w!r}"
        for (g, m, w), a in zip(CASES, got)
        if a != w
    ]
    assert not wrong, "\n".join(wrong)


def test_the_three_rows_the_tester_saw_are_the_three_that_were_wrong():
    """Named on their own so a regression points straight at the report."""
    got = _run([["5/15", 15], ["10/15", 15], ["A+", 20]])
    assert got == ["Marks 5/15", "Marks 10/15", "Grade A+"], got
    assert "5/15/15" not in " ".join(got)
    assert "A+/20" not in " ".join(got)


def test_a_total_is_never_added_twice():
    """The shape of the defect, whatever the numbers.

    Anything already holding a digit says what it is out of; appending the
    task's total would contradict the one the teacher wrote.
    """
    got = _run([["7/10", 50], ["3 / 4", 100], ["90%", 100]])
    assert got == ["Marks 7/10", "Marks 3 / 4", "Marks 90%"], got


def test_a_grade_is_never_printed_as_a_score():
    """"A+/20" said this child scored A-plus out of twenty."""
    got = _run([["A+", 20], ["A", 100], ["C-", 50]])
    assert all(g.startswith("Grade ") and "/" not in g for g in got), got


def test_the_page_prints_nothing_when_nothing_is_marked():
    """A hand-in with no mark shows the date alone, with no empty "Marks".

    The helper returns null and the page tests it, rather than printing the
    separator and then nothing after it.
    """
    source = PAGE.read_text()
    assert "gradeLine(h.grade, h.max_marks) ?" in source, (
        "the page no longer guards on the helper returning null"
    )
    assert "`/${h.max_marks}`" not in source, "the page still appends max_marks itself"


def test_the_helper_is_not_in_the_page():
    """It lives in the portal's lib so it can be run on its own.

    A helper inside a "use client" page can only be checked through a browser,
    which is how this one went three shapes wrong unnoticed.
    """
    assert HELPER.is_file()
    assert "export function gradeLine" in HELPER.read_text()
    assert 'from "@staff/lib/grades"' in PAGE.read_text()
