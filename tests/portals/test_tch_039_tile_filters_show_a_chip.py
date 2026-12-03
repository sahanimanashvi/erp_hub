"""TCH-039: a filter that is on says so, and can be turned off on its own.

On the staff Students page the tiles filter the roster correctly — the tester
confirmed Boys gave 10 male rows of 21, clicking it again cleared, and the
counts matched the rows. What the toolbar never grew was a chip: with a filter
on it showed only "Clear filters", so the case's step 3, "click the chip
'Girls x'", could not be carried out at all.

"Clear filters" is also all-or-nothing, which is the same gap seen from the
other side: a teacher who had picked a class and then Girls could only drop
both at once.

`FilterBar` now takes an optional `chips`, and the Students page passes one per
filter that is on. These tests read the source, because what was missing is a
piece of markup; the behaviour of the chips is proved by walking the case in a
browser, which is recorded on the pull request.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
BAR = ROOT / "packages" / "shared-ui" / "src" / "list-tools.tsx"
PAGE = ROOT / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "students" / "page.tsx"
INDEX = ROOT / "packages" / "shared-ui" / "src" / "index.ts"


def test_the_filter_bar_can_render_chips_at_all():
    """The piece that did not exist."""
    source = BAR.read_text()
    assert "chips?: FilterChip[]" in source, "FilterBar still takes no chips"
    assert "interface FilterChip" in source
    for field in ("key:", "label:", "onClear:"):
        assert field in source.split("interface FilterChip")[1][:400], f"a chip has no {field}"


def test_a_chip_clears_only_itself():
    """The whole point of a chip next to "Clear filters".

    The chip's own handler has to be the one the page passed, not the bar's
    `onClear` — wiring it to `onClear` would make it a second Clear-all button
    and leave the case's step 3 proving nothing.
    """
    source = BAR.read_text()
    chip_block = re.search(r"shown\.map\(\(c\) => \((.*?)\)\)\}", source, re.S)
    assert chip_block is not None, "the chips are not rendered from `shown`"
    body = chip_block.group(1)
    assert "onClick={c.onClear}" in body, "the chip does not call its own onClear"
    assert "onClear}" in body and "onClick={onClear}" not in body, (
        "the chip is wired to the bar's Clear-all handler"
    )


def test_chips_are_opt_in_so_the_other_list_pages_are_untouched():
    """46 pages use this bar; only the one with the bug asked for chips.

    `chips` is optional and an absent list must render nothing, so every other
    page's toolbar is exactly what it was.
    """
    source = BAR.read_text()
    assert "chips?: " in source, "chips is not optional"
    assert "chips?.filter" in source and "?? []" in source, (
        "an absent chips list is not handled, so other pages could change"
    )
    assert "shown.length > 0 &&" in source, "an empty chips list still renders a container"


def test_the_clear_all_button_is_still_there():
    """The chips are an addition. The tester used Clear filters and it worked."""
    source = BAR.read_text()
    assert "Clear filters" in source
    assert "active > 0 &&" in source


def test_the_type_is_exported_so_a_page_can_build_a_chip():
    assert "type FilterChip," in INDEX.read_text()


def test_the_students_page_passes_a_chip_for_every_filter_it_has():
    """Search, class, section and gender — the four the bar already counts.

    `activeFilters` is built from exactly these four, so a chip missing for one
    of them would mean a filter that is on, counted, and still unnamed.
    """
    source = PAGE.read_text()
    assert "chips={filterChips}" in source, "the page does not pass its chips to the bar"
    chips = re.search(r"const filterChips = useMemo\(\(\) => \{(.*?)\n  \}, \[", source, re.S)
    assert chips is not None, "filterChips is gone"
    body = chips.group(1)
    for key in ("search", "class", "section", "gender"):
        assert f'key: "{key}"' in body, f"no chip for the {key} filter"


def test_the_gender_chip_reads_the_same_word_as_its_tile():
    """"Girls", as the case asks, and as the tile and the Gender select say.

    The label comes from the one TILE_LABEL map rather than a string written
    out again beside the chip, so the tile and the chip cannot come to disagree.
    """
    source = PAGE.read_text()
    assert "const TILE_LABEL: Record<Tile, string>" in source
    assert '"Boys"' in source and '"Girls"' in source
    assert "label: TILE_LABEL[tile]" in source, "the gender chip does not use TILE_LABEL"
    labels = re.search(r"const TILE_LABEL: Record<Tile, string> = \{(.*?)\};", source, re.S).group(1)
    assert 'boys: "Boys"' in labels and 'girls: "Girls"' in labels


def test_clearing_the_class_chip_clears_the_section_with_it():
    """A section belongs to a class; left alone it would filter to nothing.

    The chip goes through `pickClass`, the same helper the Class select uses,
    which is what already clears the section.
    """
    source = PAGE.read_text()
    class_chip = re.search(r'key: "class".*?\}\)', source, re.S).group(0)
    assert "pickClass(\"\")" in class_chip, "the class chip does not go through pickClass"


def test_a_chip_says_what_it_clears_for_a_screen_reader():
    """The chip's visible text is one word; on its own "Girls x" is not a label."""
    source = BAR.read_text()
    assert "aria-label={`Clear the ${c.key} filter: ${c.label}`}" in source
