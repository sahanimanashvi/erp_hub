"""PAI-019: on a phone the parent top bar's child switcher shrinks, so it never covers the assistant button."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
TOPBAR = ERP / "frontend" / "website" / "portals" / "parent" / "components" / "shell" / "Topbar.tsx"


def test_the_child_switcher_can_shrink_down_to_its_select() -> None:
    source = TOPBAR.read_text(encoding="utf-8")
    assert '<div className="relative min-w-0">' in source
    assert 'className="flex min-w-0 items-center gap-2 rounded-xl' in source
    assert 'className="min-w-0 max-w-full appearance-none truncate' in source


def test_the_right_hand_buttons_keep_their_room() -> None:
    source = TOPBAR.read_text(encoding="utf-8")
    assert 'className="flex shrink-0 items-center gap-2 sm:gap-4"' in source
