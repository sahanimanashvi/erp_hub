"""Student BUG-009: the student portal calls its course list "My Subjects".

Only the words a pupil reads change. The route stays /student/courses (links
and bookmarks keep working) and the code and API still say course.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(student)" / "student" / "(app)"
SIDEBAR = WEB / "portals" / "student" / "components" / "shell" / "Sidebar.tsx"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_sidebar_says_my_subjects_and_keeps_the_route() -> None:
    src = read(SIDEBAR)
    assert '{ href: "/courses", label: "My Subjects", icon: BookOpen },' in src
    assert "My Courses" not in src


def test_the_page_says_subjects() -> None:
    src = read(APP / "courses" / "page.tsx")
    assert ">My Subjects</h1>" in src
    assert 'title="No subjects yet" hint="Subjects assigned to your class will show up here."' in src
    assert "Your subjects appear here once the school places you in a class." in src
    assert ">Enrolled Subjects</h2>" in src and ">Total Subjects</p>" in src
    assert "Open subject" in src
    assert "href={`/courses/${c.id}`}" in src


def test_the_links_to_it_say_subjects() -> None:
    assert "Back to subjects" in read(APP / "courses" / "[id]" / "page.tsx")
    assert 'label: "Enrolled Subjects"' in read(APP / "dashboard" / "page.tsx")
    assert 'label: "Subjects Enrolled"' in read(APP / "profile" / "page.tsx")


def test_no_student_page_still_says_courses_to_the_pupil() -> None:
    pages = [SIDEBAR, *APP.joinpath("courses").rglob("page.tsx"),
             APP / "dashboard" / "page.tsx", APP / "profile" / "page.tsx"]
    for p in pages:
        src = read(p)
        for words in ("My Courses", "Enrolled Courses", "Total Courses", "Courses Enrolled",
                      "No courses yet", "Back to courses", "Open course"):
            assert words not in src, f"{p.name} still says {words!r}"
