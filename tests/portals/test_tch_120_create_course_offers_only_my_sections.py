"""TCH-120: Create Course offers only the teacher's own sections.

On My Subjects > <subject> > Courses, the Create Course dialog listed every
section in the school (api.sections()), so choosing another class's section was
refused on Save. It now offers the sections lib/my-classes gives (the rule the
lms create_course check enforces), preferring those the teacher teaches this
subject in, and says when there are none.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(staff)" / "staff"
        / "(app)" / "subjects" / "[subjectId]" / "page.tsx").read_text()


def test_tch_120_the_dialog_is_given_the_teachers_own_sections():
    assert 'import { useMyClasses } from "@staff/lib/my-classes";' in PAGE
    assert "sections={offer}" in PAGE
    assert "sectionsQ.data?.items ?? []).map((s) => ({ id: s.id, label: sectionLabel" not in PAGE


def test_tch_120_it_prefers_the_sections_this_subject_is_taught_in():
    assert "my.subjectIdsBySection.get(o.sectionId)?.has(subjectId)" in PAGE


def test_tch_120_an_empty_list_says_why():
    assert '"No classes assigned to you"' in PAGE
