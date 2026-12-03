"""The class ladder and name pools from demo_school.py, so both seeds agree on them."""
from __future__ import annotations

import importlib.util
import pathlib

_spec = importlib.util.spec_from_file_location(
    "demo_school", pathlib.Path(__file__).resolve().parent.parent / "demo_school.py")
_demo = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_demo)  # type: ignore[union-attr]

CLASSES = _demo.CLASSES                    # [(name, level, code, age)]
THREE_SECTIONS = _demo.THREE_SECTIONS
SUBJECTS = _demo.SUBJECTS
SUBJECT_NAME = _demo.SUBJECT_NAME
STAGE_SUBJECTS = _demo.STAGE_SUBJECTS
EXAMINED = _demo.EXAMINED
BOYS, GIRLS, SURNAMES = _demo.BOYS, _demo.GIRLS, _demo.SURNAMES
HOUSES = _demo.HOUSES
FACULTY = _demo.FACULTY
SUPPORT_ROLES = _demo.SUPPORT_ROLES
NAMED_STAFF = _demo.NAMED_STAFF
PARENT_CHILDREN = _demo.PARENT_CHILDREN
STUDENT_LOGINS = _demo.STUDENT_LOGINS
PARENT_EMAIL = _demo.PARENT_EMAIL
stage_of = _demo.stage_of
birth_date = _demo.birth_date
section_subjects = _demo.section_subjects
section_size = _demo.section_size

CLASS_ORDER = [c[0] for c in CLASSES]
CLASS_AGE = {c[0]: c[3] for c in CLASSES}
CLASS_LEVEL = {c[0]: c[1] for c in CLASSES}
