"""E2E-016: an exam's dates follow its papers when the papers set them.

PR scheduled an exam whose papers ran 09-11 Nov, then moved all three to
16-18 Nov; the exam read 09 Nov - 18 Nov, because saving a datesheet only ever
widened the window, while the drawer says "The exam's dates follow these
papers". A window the papers set now follows them; a window the school chose
itself still only widens, so saving one paper does not collapse it.
"""

from __future__ import annotations

import os
from datetime import date

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.exam_papers import exam_window  # noqa: E402


def d(day: int, month: int = 11) -> date:
    return date(2026, month, day)


def test_e2e_016_moved_papers_move_the_exam():
    assert exam_window(d(9), d(11), [d(9), d(10), d(11)], [d(16), d(17), d(18)]) == (d(16), d(18))


def test_e2e_016_a_dropped_last_paper_narrows_it_too():
    assert exam_window(d(9), d(11), [d(9), d(10), d(11)], [d(9), d(10)]) == (d(9), d(10))


def test_e2e_016_a_window_the_school_chose_is_not_collapsed_by_one_paper():
    # 20-24 Oct set on the exam, no papers yet; the first paper is on 21 Oct.
    assert exam_window(d(20, 10), d(24, 10), [], [d(21, 10)]) == (d(20, 10), d(24, 10))


def test_e2e_016_a_chosen_window_still_widens_to_fit():
    assert exam_window(d(20, 10), d(24, 10), [d(21, 10)], [d(21, 10), d(27, 10)]) == (d(20, 10), d(27, 10))


def test_e2e_016_no_dated_paper_and_no_window():
    assert exam_window(d(9), d(11), [d(9)], []) == (d(9), d(11))
    assert exam_window(None, None, [], [d(16), d(18)]) == (d(16), d(18))
