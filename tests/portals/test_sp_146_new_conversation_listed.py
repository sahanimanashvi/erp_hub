"""SP-146: a new tutor conversation appears in the student's history without a reload."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "tutor" / "page.tsx"


def test_a_successful_answer_refreshes_the_history() -> None:
    source = PAGE.read_text(encoding="utf-8")
    ask = source[source.index("const ask = useMutation({"):source.index("function send(text: string)")]
    success = ask[ask.index("onSuccess"):ask.index("onError")]
    assert 'qc.invalidateQueries({ queryKey: ["tutor-conversations"] })' in success
