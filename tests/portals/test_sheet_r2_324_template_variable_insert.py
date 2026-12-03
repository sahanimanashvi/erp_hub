"""Principal BUG-324 (re-test): Setup > Notification Templates.

The saved Fee Due Reminder read "Ple{school_name}ase pay": Insert variable used
the field's selectionStart even when the field had never been clicked into
(or had lost its caret), a stale position. Now:

* the editor keeps the last caret of each field as it moves, and a variable goes
  at the real caret, or at the end when the field has none;
* a caret inside a word moves to the end of the word, and a selection cutting
  into a word is not replaced, so a variable never splits a word; spaces are
  added as needed;
* a variable glued to a word (any script) is flagged in the editor and on the
  list ("Needs fixing"), and Save is refused for it here and in erp-service;
* an already-broken saved template can be mended: "Fix this template" opens it,
  "Fix spacing" moves each variable out of its word in the editor only, and a
  save the API refuses keeps the editor open with the reason.

The helpers are run for real through Node (type annotations stripped).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "setup" / "notifications" / "page.tsx").read_text(encoding="utf-8")
HELPERS = PAGE[PAGE.index("/** A letter, digit or vowel sign"):PAGE.index("function unknownPlaceholders(")]
MODAL = PAGE[PAGE.index("function EditTemplateModal("):]

CASES = {
    "place": [
        # value, caret (or None), expected text
        ["Please pay", [3, 3], "Please {school_name} pay"],
        ["Please pay", None, "Please pay {school_name}"],
        ["Please pay", [0, 0], "{school_name} Please pay"],
        ["Please pay", [7, 7], "Please {school_name} pay"],
        ["Dear ,", [5, 5], "Dear {school_name},"],
        ["Please pay", [2, 4], "Please {school_name} pay"],
        ["Please pay", [7, 10], "Please {school_name}"],
        ["", None, "{school_name}"],
        ["कृपया भुगतान", [2, 2], "कृपया {school_name} भुगतान"],
    ],
    "unglue": [
        ["Ple{school_name}ase pay", "Please {school_name} pay"],
        ["Dear{student_name}, hi", "Dear {student_name}, hi"],
        ["{amount_due}is due", "{amount_due} is due"],
        ["{amount_due} is due for {student_name}.", "{amount_due} is due for {student_name}."],
        ["{a_b}{c_d} ok", "{a_b}{c_d} ok"],
    ],
    "glued": [
        ["Ple{school_name}ase", True],
        ["पे{school_name}", True],
        ["{student_name}'s fee", False],
        ["Due: {amount_due}.", False],
    ],
}

HARNESS = """
const cases = JSON.parse(process.argv[2]);
const out = {
  place: cases.place.map(([v, c]) => placeVariable(v, "{school_name}", c ? { start: c[0], end: c[1] } : null).text),
  unglue: cases.unglue.map(([v]) => unglueVariables(v)),
  glued: cases.glued.map(([v]) => GLUED.test(v)),
};
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def results(tmp_path_factory):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    f = tmp_path_factory.mktemp("bug324") / "helpers.mts"
    f.write_text(HELPERS + HARNESS, encoding="utf-8")
    run = subprocess.run([node, "--experimental-strip-types", "--no-warnings", str(f), json.dumps(CASES)],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


def test_a_variable_goes_at_the_caret_or_the_end_and_never_splits_a_word(results) -> None:
    for (value, caret, want), got in zip(CASES["place"], results["place"]):
        assert got == want, (value, caret)


def test_fix_spacing_mends_a_broken_template(results) -> None:
    for (value, want), got in zip(CASES["unglue"], results["unglue"]):
        assert got == want, value


def test_a_glued_variable_is_caught_in_any_script(results) -> None:
    for (value, want), got in zip(CASES["glued"], results["glued"]):
        assert got is want, value


def test_the_editor_tracks_the_real_caret() -> None:
    for field in ("subject", "message"):
        assert f'onSelect={{track("{field}")}} onKeyUp={{track("{field}")}} onClick={{track("{field}")}}' in MODAL
    assert "document.activeElement === el" in MODAL
    assert ": caret.current[target];" in MODAL
    assert "placeVariable(value, token, at0)" in MODAL


def test_a_broken_saved_template_can_be_mended_and_saved() -> None:
    assert "Needs fixing" in PAGE and "Fix this template" in PAGE
    assert "onClick={fixSpacing}" in MODAL and ">Fix spacing</button>" in MODAL
    # The editor closes only when the save went through; a refusal is said in it.
    assert "if (!why) setEditing(null);" in PAGE
    assert "const refused = await onSave(event, s, m);" in MODAL and "if (refused) setError(refused);" in MODAL


def test_the_page_exports_only_its_component() -> None:
    import re
    assert not re.search(r"^export (const|function) (?!default)", PAGE, re.M)
