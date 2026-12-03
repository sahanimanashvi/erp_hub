"""Principal BUG-43 (re-test): printing the timetable gave a blank preview.

The earlier fix moved the grid onto the shell's print isolation, but the
editable grid's cells are <button>s (to open or fill a period) and the shell's
print rules hide every button on paper - so the sheet kept its headings and
times and lost every period. Paper now gets a read-only copy of the grid."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "timetable" / "page.tsx").read_text(encoding="utf-8")
GRID = (ERP / "packages" / "shared-ui" / "src" / "timetable-grid.tsx").read_text(encoding="utf-8")
CSS = (WEB / "app" / "(principal)" / "globals.css").read_text(encoding="utf-8")


def test_the_shell_hides_buttons_on_paper_and_editable_cells_are_buttons() -> None:
    # The cause, so this test fails loudly if either side changes.
    assert re.search(r"@media print\s*{\s*aside, header, nav, button", CSS)
    assert "onCellClick ? (" in GRID and "<button" in GRID


def test_the_editable_grid_is_screen_only() -> None:
    screen = PAGE[PAGE.index('data-testid="tt-screen-grid"') - 60:PAGE.index('data-testid="tt-print-grid"')]
    assert 'className="print:hidden"' in screen
    assert "onCellClick={onCell}" in screen


def test_paper_gets_a_read_only_grid_inside_the_print_root() -> None:
    root = PAGE[PAGE.index('<Card className="print-root">'):]
    root = root[:root.index("</Card>")]
    i = root.index('data-testid="tt-print-grid"')
    block = root[i - 80:root.index("</div>", i)]
    assert 'className="hidden print:block"' in block
    grid = block[block.index("<TimetableGrid"):]
    grid = grid[:grid.index("/>")]
    # No click handlers: plain cells, which the button rule cannot blank.
    assert "onCellClick" not in grid and "onRemove" not in grid
    assert "entries={entries}" in grid and "dayCount={shownDays}" in grid


def test_print_uses_isolation_landscape() -> None:
    assert 'document.body.classList.add("print-isolate")' in PAGE
    assert "@page { size: A4 landscape" in PAGE
    assert "onClick={printTimetable}" in PAGE
