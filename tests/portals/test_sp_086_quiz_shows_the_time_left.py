"""SP-086: a student taking a quiz can see the time they have left.

The refusal this case asks for already worked: submitting after the window
closed answered "Time is up - this attempt can no longer be submitted." with a
Back button. The case failed on its SUSPECT note instead, and the tester was
right - there was no countdown anywhere on the attempt page. `duration_mins`
appeared once, in a line of detail at the top, and nothing afterwards said how
long was left. A student worked on past the end with no warning and lost the
attempt.

The server had already been prepared for this: ExamAttemptOut carries
`started_at` with a comment saying it is there "so a client can count down the
same deadline submit_attempt enforces". The portal never read it.

The one thing that matters beyond showing a number is that the number agrees
with the server. These tests pin the shape of that agreement, and that Submit is
still the thing the server refuses - which is what keeps this case's own
expected result reachable.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
TAKE = ROOT / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "online-exams" / "page.tsx"
TYPES = ROOT / "packages" / "shared-api" / "src" / "types.ts"
SERVER = ROOT / "backend" / "erp-service" / "app" / "api" / "routes" / "online_exams.py"
SCHEMAS = ROOT / "backend" / "erp-service" / "app" / "schemas.py"


def _deadline_block(source: str) -> str:
    start = source.index("const deadline = useMemo(")
    return source[start : source.index("}, [", start)]


def test_the_attempt_page_counts_down() -> None:
    source = TAKE.read_text()
    assert 'role="timer"' in source, (
        "nothing on the attempt page tells the student how long is left"
    )
    assert "left`" in source or "left\"" in source, "the countdown has to show the time remaining"
    assert "setInterval" in source, "the countdown has to tick"


def test_the_countdown_uses_the_same_deadline_as_the_server() -> None:
    """A clock that disagrees with the server is worse than no clock."""
    block = _deadline_block(TAKE.read_text())
    assert "startedAt" in block and "scheduled_at" in block, (
        "the deadline must consider both the student's own clock and the exam "
        "window, the way _deadline does"
    )
    assert "Math.min" in block, (
        "the deadline is the EARLIER of the two - starting late must not extend "
        "the paper"
    )
    # And the server's own rule still reads that way.
    server = SERVER.read_text()
    rule = server[server.index("def _deadline(") : server.index("def _deadline(") + 900]
    assert "min(ends)" in rule and "started_at" in rule and "scheduled_at" in rule, (
        "_deadline has changed shape; the portal's countdown has to follow it"
    )


def test_the_client_is_given_the_start_of_its_own_clock() -> None:
    assert re.search(r"started_at:\s*datetime \| None", SCHEMAS.read_text()), (
        "ExamAttemptOut no longer carries started_at, so the countdown cannot "
        "know when this student's clock started"
    )
    assert re.search(r"started_at: string \| null;", TYPES.read_text()), (
        "the ExamAttempt type has to carry started_at for the take view to read"
    )


def test_when_the_time_runs_out_the_page_says_so_in_the_server_s_words() -> None:
    source = TAKE.read_text()
    assert "Time is up — this attempt can no longer be submitted." in source, (
        "the page has to say what has happened when the clock runs out, in the "
        "same words the server uses"
    )
    assert "Time is up — this attempt can no longer be submitted." in SERVER.read_text(), (
        "the server's message has changed; the attempt page quotes it"
    )


def test_submit_is_still_what_the_server_refuses() -> None:
    """The case's own expected result is the refusal, so Submit must stay put."""
    source = TAKE.read_text()
    assert "Submit quiz" in source, "the Submit button is gone"
    disabled = re.search(r"disabled=\{submitMut\.isPending \|\| !attemptId\}", source)
    assert disabled, (
        "Submit is now disabled on some other condition - if the page blocks "
        "the click itself, the student never sees the server's refusal and "
        "SP-086 can no longer be walked"
    )
