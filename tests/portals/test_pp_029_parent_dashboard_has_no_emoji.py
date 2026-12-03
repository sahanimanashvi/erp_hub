"""PP-029: the parent dashboard draws icons, not emoji.

The greeting read "Hi, <parent> 👋", the Performance card's icon was 📈, and
the two empty states said "No classes today. 🎉" and "Nothing pending ✅".
That breaks the platform's UI rule - no emoji in the interface, use the SVG
icons - and it breaks it on the first screen a parent sees. An emoji is also
not a thing the product controls: the same character is a different drawing on
Android, iOS, Windows and every browser, and a screen reader reads it aloud as
"waving hand".

The greeting and the two empty states now say what they have to say in words,
and the Performance card uses the lucide TrendingUp glyph like every other icon
on the page.

The rest of the case - "Hi, <parent first name>" and "Here's how <child given
name> is doing." - the tester reports as already correct, so the tests below
pin the shape of both: the greeting takes a first name through givenName(),
which is also what the case's "ADM-12 Riya" clause is about.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these read the page's source as WEB-028's do, and the browser walk
in the PR covers the rendered screen.
"""

from __future__ import annotations

import pathlib
import re

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(parent)"
    / "parent"
    / "(app)"
    / "dashboard"
    / "page.tsx"
)

#: Pictographs and the variation selector that forces emoji presentation on a
#: character that would otherwise be text. Plain dingbats stay out: an arrow in
#: a link is a text glyph, not a picture of one.
EMOJI = re.compile("[\U0001f000-\U0001faff✅✨❌️]")


def test_the_dashboard_holds_no_emoji() -> None:
    """The defect exactly: 👋 in the greeting, 📈, ✅ and 🎉 on the cards."""
    found = sorted(set(EMOJI.findall(PAGE.read_text())))
    assert not found, f"emoji in the parent dashboard: {[hex(ord(c)) for c in found]}"


def test_the_greeting_is_the_parents_first_name_and_nothing_else() -> None:
    """What the case reads first: "Hi, <P1 first name>"."""
    source = PAGE.read_text()
    greetings = re.findall(r"title=\{`Hi, \$\{parentName\}([^`]*)`\}", source)
    assert greetings, "the dashboard no longer greets the parent by name"
    for tail in greetings:
        assert tail == "", f"the greeting carries something after the name: {tail!r}"
    assert "givenName(" in source, (
        "the greeting no longer goes through givenName() - the case asks for a first name, "
        'and for the first word without digits when a record starts with a code ("ADM-12 Riya")'
    )


def test_the_subtitle_names_the_child_being_viewed() -> None:
    """The other half of the expected result."""
    assert "Here's how ${childFirst} is doing." in PAGE.read_text().replace("&apos;", "'").replace(
        "’", "'"
    ), "the dashboard subtitle no longer says how the viewed child is doing"


def test_the_performance_card_draws_a_lucide_icon() -> None:
    """The emoji that was an icon's job."""
    source = PAGE.read_text()
    assert "<TrendingUp " in source, "the Performance card has lost its icon"
    assert re.search(r"import \{[^}]*\bTrendingUp\b", source, re.S), "TrendingUp is not imported"


def test_the_empty_states_say_their_piece_in_words() -> None:
    """Both lines the tester saw an emoji on."""
    source = PAGE.read_text()
    assert ">No classes today.<" in source, "the schedule's empty state has changed wording"
    assert ">Nothing pending<" in source, "the assignments' empty state has changed wording"
