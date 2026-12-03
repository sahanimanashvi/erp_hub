"""PP-017: the parent's Courses page names the child being viewed.

On its own `first_name` is not the child: siblings "QA Student One" and "QA
Student Three" both read as "QA Student", so the subtitle said the same thing
whichever child was chosen. This reads the source rather than a running portal;
the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(parent)"
    / "parent"
    / "(app)"
    / "courses"
    / "page.tsx"
).read_text()


def test_pp017_the_subtitle_uses_the_full_name():
    assert "activeChild.last_name" in PAGE
    assert "What ${childName} is learning." in PAGE
    assert "What ${activeChild.first_name} is learning." not in PAGE
