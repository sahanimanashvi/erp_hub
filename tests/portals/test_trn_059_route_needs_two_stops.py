"""TRN-059: Assign Stoppage To Route refuses a route with fewer than two stops, as the wizard does."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "transport" / "assign-stoppage" / "page.tsx"


def test_the_save_button_checks_before_it_saves() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert source.index("if (stops.length < 2) return setError(") < source.index('setError(""); save.mutate();')
