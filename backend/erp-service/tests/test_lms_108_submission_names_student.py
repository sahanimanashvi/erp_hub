"""LMS-108: the teacher's bell names the student who handed in.

The notification read the name from the profile JSON, which is empty for a student
created the normal way, so it said "A student handed in their work". The names
live in the columns, and _student_name already knows that.
"""

from __future__ import annotations

import inspect
import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes import homework as routes  # noqa: E402


def test_a_student_with_an_empty_profile_is_still_named() -> None:
    student = SimpleNamespace(first_name="QA Student", last_name="One", profile={})
    assert routes._student_name(student) == "QA Student One"


def test_the_notification_takes_its_name_from_student_name() -> None:
    source = inspect.getsource(routes.submit_homework)
    assert "name = _student_name(student)" in source
    assert "body=f\"{name or 'A student'} handed in their work\"" in source
    assert ".get('first_name'" not in source
