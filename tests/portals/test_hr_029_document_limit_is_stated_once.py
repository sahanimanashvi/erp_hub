"""HR-029: Add Employee states one size limit for its documents, not three.

The uploads themselves were right - 500 KB and 1.5 MB files turned to
"Uploaded" with their file name, a 3 MB file was refused with
"File too large - max 2MB." and the bin put a row back to "Pending" - but the
page gave three answers to the same question: the section said "max 1MB each",
the form accepted 1.5 MB without a word, and the refusal quoted 2 MB.

2 MB is the real rule on the staff side: it is what `uploadDoc` enforces, what
the refusal says, and what the sibling staff form (AddTeacherForm) has always
told the reader. So the stray number was the caption, and it now reads 2 MB.
Admissions keeps its own 1 MB rule - a different form, a different case.

These tests read the source: the defect is wording against a constant, and the
pair only stays honest if they are checked together.
"""

from __future__ import annotations

import pathlib
import re

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
ADD_EMPLOYEE = (
    WEBSITE / "app" / "(principal)" / "app" / "(app)" / "staff" / "add" / "page.tsx"
)
ADD_TEACHER_FORM = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "staff" / "AddTeacherForm.tsx"
ADMISSIONS = (
    WEBSITE / "app" / "(principal)" / "app" / "(app)" / "admissions" / "start" / "page.tsx"
)


def _enforced_megabytes(source: str) -> int:
    """The limit uploadDoc actually applies, in MB."""
    match = re.search(r"file\.size > (\d+) \* 1024 \* 1024", source)
    assert match, "the document upload no longer checks a size at all"
    return int(match.group(1))


def test_the_caption_states_the_limit_that_is_enforced() -> None:
    source = ADD_EMPLOYEE.read_text()
    mb = _enforced_megabytes(source)
    assert f"PDF, DOC or JPEG, max {mb}MB each." in source, (
        f"the section promises a different limit from the {mb} MB uploadDoc "
        "enforces - the reader is told one number and the form applies another"
    )


def test_the_refusal_quotes_the_same_limit() -> None:
    source = ADD_EMPLOYEE.read_text()
    mb = _enforced_megabytes(source)
    assert f'notify("File too large — max {mb}MB.")' in source, (
        "the refusal message and the enforced limit have drifted apart"
    )


def test_the_sibling_staff_form_still_says_the_same_thing() -> None:
    """Both staff forms upload the same documents; one limit between them."""
    mb = _enforced_megabytes(ADD_EMPLOYEE.read_text())
    assert f"(Max {mb}MB each)" in ADD_TEACHER_FORM.read_text(), (
        "the two staff forms now state different document limits"
    )


def test_admissions_keeps_its_own_smaller_limit() -> None:
    """A different form with a different rule - this fix must not move it."""
    source = ADMISSIONS.read_text()
    assert "file.size > 1024 * 1024" in source
    assert "Max 1MB each" in source
