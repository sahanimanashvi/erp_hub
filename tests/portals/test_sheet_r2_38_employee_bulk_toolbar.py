"""Principal BUG-38 (round 2): Employees' bulk actions and contextual toolbar.

Round 1 put the selection actions in a bar above the table: ticking a row lower
down the page left it out of sight, it offered Mark active and Mark inactive
whatever the ticked employees were, Mark inactive ran at once with no word of
progress, and nothing showed which rows were ticked. Now the bar floats at the
foot of the screen while anything is ticked (count, select all matching, clear),
offers only the status change that applies, confirms Mark inactive, says how far
a bulk change has got, exports just the selection, highlights ticked rows, and
Esc clears the selection.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "page.tsx").read_text(encoding="utf-8")
BAR = PAGE[PAGE.index('data-testid="bulk-toolbar"'):PAGE.index("{confirmInactive && (")]


def test_the_toolbar_floats_in_view_while_anything_is_selected() -> None:
    assert '{selectedCount > 0 && (\n        <div className="pointer-events-none fixed bottom-4' in PAGE
    assert '<BulkActionBar selection={selection} total={total} noun="employees">' in BAR
    # Room under the pager so the bar never covers it.
    assert '{selectedCount > 0 && <div className="h-20" aria-hidden="true" />}' in PAGE


def test_only_the_status_change_that_applies_is_offered() -> None:
    assert "{selectedStatus.inactive && (" in BAR and "{selectedStatus.active && (" in BAR
    assert 'recs.some((s) => s.status === "active")' in PAGE


def test_mark_inactive_is_confirmed_and_progress_is_shown() -> None:
    assert "onClick={() => setConfirmInactive(true)}" in BAR
    assert 'onConfirm={() => bulkStatusMut.mutate("inactive")}' in PAGE
    assert "Updating {bulkProgress.done} of {bulkProgress.of}" in BAR
    # Employees already in that state are not written again.
    assert "const todo = recs.filter((s) => s.status !== status)" in PAGE


def test_export_selected_and_print_work_on_the_selection() -> None:
    assert "onClick={() => void exportCsv(true)}" in BAR and "Export selected" in BAR
    assert "onClick={() => void openPrint()}" in BAR
    assert "onlySelected && !selection.allMatching" in PAGE


def test_ticked_rows_are_highlighted_and_esc_clears() -> None:
    assert 'aria-selected={selection.isSelected(s.id)}' in PAGE
    assert 'selection.isSelected(s.id) ? "bg-brand-50/60' in PAGE
    assert 'if (e.key !== "Escape" || bulkBusy) return;' in PAGE


def test_bulk_status_is_declared_before_it_is_read() -> None:
    # bulkBusy reads the mutations, so it must come after both (a const read early throws).
    assert PAGE.index("const bulkStatusMut = useMutation") < PAGE.index("const bulkBusy =")
    assert PAGE.index("const bulkMut = useMutation") < PAGE.index("const bulkBusy =")
